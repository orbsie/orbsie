/**
 * Measures how smoothly the fixture island builds, as streamed records
 * trickle in or as one buffered burst, and how often the app shell commits
 * while the finished game plays. Fixture generation only (no model calls).
 *
 * Usage:
 *   TEST_URL=http://127.0.0.1:3741 node scripts/measure-build-smoothness.mjs
 *
 * Options (environment):
 * - BUILD_VIEWPORTS=desktop,mobile   1440x900 and 390x844 (touch, DPR 2).
 * - BUILD_STREAM=trickle|burst       trickle: the fixture server's paced
 *                                    stream; burst: the whole stream in one
 *                                    buffered response, as a resumed or
 *                                    replayed stream arrives.
 * - BUILD_FIXTURE=legacy|modern      the first-build fixture stream; modern
 *                                    adds a game program whose crystals lie on
 *                                    the held-forward route, so play scores.
 * - BUILD_THROTTLE=4                 CDP CPU throttling rate after load.
 * - BUILD_RUNS=6                     fresh pages per viewport.
 * - BUILD_PLAY_SECONDS=10            play the finished island this long and
 *                                    count app-shell commits (0 skips it).
 *                                    Component names need an unmangled build
 *                                    (`next build --profile --no-mangling`).
 * - BUILD_MORPH=1                    sample every formation's morph progress
 *                                    each frame (adds a little frame work).
 * - BUILD_HISTORY_OBJECTS=N          after the build, grow the world to N
 *                                    objects and recolor all of them with two
 *                                    scripted follow-ups (local deterministic
 *                                    streams), then Undo and Redo that
 *                                    recolor and measure how the N morphs
 *                                    start: first and last start after the
 *                                    click, when each new appearance (shape
 *                                    or in-place recolor) is installed, the
 *                                    click task, each streamed set_material
 *                                    record's cost, long tasks and frames
 *                                    (0 skips).
 * - BUILD_HISTORY_CPU_PROFILE=path-prefix  save a V8 CPU profile of each
 *                                    history step (recolor, undo, redo).
 * - BUILD_CPU_PROFILE=path-prefix    save a V8 CPU profile of each build.
 * - BUILD_TASKS=1                    trace each build's main-thread tasks
 *                                    (Chromium tracing, toplevel and user
 *                                    timing only) and report the exact
 *                                    length of any task, long or not: the
 *                                    task that handles the Create submit,
 *                                    the longest tasks in the second after
 *                                    it, every task that handles a local
 *                                    save (an IndexedDB read or a completed
 *                                    transaction), the task that shows
 *                                    "Saved on this device" and the one
 *                                    that shows the finished build. Also
 *                                    reports in which frame after the
 *                                    submit the prompt is first legible in
 *                                    the chat panel, with at least half its
 *                                    bubble inside the panel's visible box
 *                                    (1 is the very next frame), in which
 *                                    it is first in the panel's DOM at all,
 *                                    and in which the workspace, with the
 *                                    descent, first shows. The legibility
 *                                    check reads layout in each frame for
 *                                    at most 1.5 s after the submit.
 * - BUILD_TRACE=path-prefix          as BUILD_TASKS, adding sampled JS
 *                                    stacks, and save each build's trace
 *                                    there for a closer look.
 * - BUILD_RENDERER=gpu|swiftshader   GL backend for headless Chromium.
 * - BUILD_OUT=path.json              also write the full report there.
 *
 * Each build is measured from the Create click until 1.2 s after the
 * completion message, so formation work and morphs that finish after the
 * message count too. "After seed" windows start at the first visible seed.
 * Long tasks come from PerformanceObserver("longtask"); under CPU throttling
 * their durations are wall time, so they include the throttling factor.
 * Requests to model, publication, account, cloud-write and non-loopback
 * endpoints are aborted.
 */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const base = process.env.TEST_URL ?? "http://127.0.0.1:3741";
const viewports = (process.env.BUILD_VIEWPORTS ?? "desktop,mobile")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);
const stream = process.env.BUILD_STREAM ?? "trickle";
const fixture = process.env.BUILD_FIXTURE ?? "legacy";
assert(["legacy", "modern"].includes(fixture), `Unknown fixture ${fixture}`);
assert(["trickle", "burst"].includes(stream), `Unknown stream ${stream}`);
const throttle = Number(process.env.BUILD_THROTTLE ?? 4);
const runs = Number(process.env.BUILD_RUNS ?? 6);
const playSeconds = Number(process.env.BUILD_PLAY_SECONDS ?? 10);
const morph = process.env.BUILD_MORPH === "1";
const historyObjects = Number(process.env.BUILD_HISTORY_OBJECTS ?? 0);
const tracePrefix = process.env.BUILD_TRACE;
const taskTiming = process.env.BUILD_TASKS === "1" || Boolean(tracePrefix);
/** Tasks after the submit task are listed for this long. */
const AFTER_SUBMIT_MS = 1000;
/** The pending prompt's legibility is checked for this long. */
const PENDING_WATCH_MS = 1500;
/** How long each history step is watched after its click or submit. */
const HISTORY_WINDOW_MS = 4000;
const HISTORY_ADD = "History fixture: add objects";
const HISTORY_RECOLOR = "History fixture: recolor every object";
const HISTORY_ADDED = "History fixture: objects added.";
const HISTORY_RECOLORED = "History fixture: every object recolored.";
/** Measurements run until this long after the completion message. */
const SETTLE_MS = 1200;
const rendererKind = process.env.BUILD_RENDERER ?? "gpu";
const FLAGSHIP =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";

const blockedAlways = [
  /^\/api\/generate\/review/,
  /^\/api\/generate\/campaign/,
  /^\/api\/chatgpt\//,
  /^\/api\/provider-session/,
  /^\/api\/publish/,
  /^\/api\/models/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/waitlist/,
  /^\/api\/auth\/sign-/,
  /^\/api\/trial\/reset-recent/,
];
const blockedWrites = [
  /^\/api\/projects/,
  /^\/api\/generation-runs/,
  /^\/api\/generated-models/,
  /^\/api\/orb-session/,
];
const browserArgs =
  rendererKind === "gpu"
    ? [
        "--use-gl=angle",
        "--use-angle=vulkan",
        "--enable-features=Vulkan",
        "--ignore-gpu-blocklist",
        "--enable-gpu",
      ]
    : [
        "--no-sandbox",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ];
const contexts = {
  desktop: { viewport: { width: 1440, height: 900 } },
  mobile: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 7a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  },
};

/** The first-build fixture stream as one buffered NDJSON body. */
async function burstBody() {
  const bundled = await build({
    entryPoints: ["src/lib/fixtures.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
  });
  const { fixtureCommands, fixtureVariantCommands } = await import(
    `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`
  );
  const commands =
    fixture === "legacy"
      ? fixtureCommands(false)
      : fixtureVariantCommands(fixture, false);
  return [...commands]
    .map((command) => JSON.stringify(command) + "\n")
    .join("");
}

/**
 * Scripted follow-up streams for the history phase, built from the world the
 * editor sends: one adds objects up to `historyObjects`, the other recolors
 * every object. Deterministic and local; no model is involved.
 */
function historyStream(project, prompt) {
  const entities = project?.entities ?? [];
  const commands = [];
  if (prompt.startsWith(HISTORY_ADD)) {
    const kinds = ["tree", "rock", "crystal", "mushroom", "flower"];
    const colors = ["#8fb866", "#bed0bc", "#a1f0d7", "#ed99b5", "#f2d27a"];
    for (let index = entities.length; index < historyObjects; index++) {
      const angle = index * 2.399;
      const radius = 7 + (index % 6);
      const kind = kinds[index % kinds.length];
      const entity = {
        id: `history-${index}`,
        label: `Grove ${kind} ${index + 1}`,
        position: [
          Math.round(Math.cos(angle) * radius * 100) / 100,
          0,
          Math.round(Math.sin(angle) * radius * 100) / 100,
        ],
        color: colors[index % colors.length],
        scale: [0.8, 0.8, 0.8],
        behavior: { type: "static" },
        stage: "seed",
      };
      commands.push({ type: "reserve_entity", entity });
      commands.push({
        type: "set_geometry",
        id: entity.id,
        geometry: { kind, detail: "refined" },
      });
    }
    commands.push({ type: "commit_revision", message: HISTORY_ADDED });
  } else {
    const palette = ["#e07a5f", "#3d405b", "#81b29a", "#f2cc8f", "#9b5de5"];
    entities.forEach((entity, index) =>
      commands.push({
        type: "set_material",
        id: entity.id,
        color: palette[index % palette.length],
      }),
    );
    commands.push({ type: "commit_revision", message: HISTORY_RECOLORED });
  }
  return commands.map((command) => JSON.stringify(command) + "\n").join("");
}

/**
 * Probe additions for BUILD_TASKS: user timing marks that place the submit,
 * each IndexedDB read and completed transaction, and the "Saved on this
 * device" commit inside the traced tasks, and the first frame that shows the
 * submitted prompt in the chat panel. Marks are only made after a submit.
 */
function taskMarks() {
  return `
    const mark = (name) => {
      if (probe.submitAt !== null) performance.mark(name);
    };
    // Registered before the page's own handlers, so the mark comes first.
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const opened = transaction.apply(this, args);
      opened.addEventListener("complete", () => mark("orbsie-probe:idb-complete"));
      return opened;
    };
    for (const method of ["get", "getAll", "getAllKeys", "openCursor"]) {
      const read = IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method] = function (...args) {
        const request = read.apply(this, args);
        request.addEventListener("success", () => mark("orbsie-probe:idb-success"));
        return request;
      };
    }
    // The share of an element's box inside every one of the clipping boxes.
    const visibleShare = (element, clips) => {
      const box = element.getBoundingClientRect();
      if (box.width <= 0 || box.height <= 0) return 0;
      let left = Math.max(box.left, 0);
      let top = Math.max(box.top, 0);
      let right = Math.min(box.right, innerWidth);
      let bottom = Math.min(box.bottom, innerHeight);
      for (const clip of clips) {
        const area = clip.getBoundingClientRect();
        left = Math.max(left, area.left);
        top = Math.max(top, area.top);
        right = Math.min(right, area.right);
        bottom = Math.min(bottom, area.bottom);
      }
      return (
        (Math.max(0, right - left) * Math.max(0, bottom - top)) /
        (box.width * box.height)
      );
    };
    // Runs before the frame's paint: what is in the DOM now shows in it.
    // The composer's motion for this frame is applied after this callback,
    // and it only grows the panel, so the legibility check is conservative.
    const pendingCheck = () => {
      if (
        probe.submitAt === null ||
        !probe.submitText ||
        (probe.pendingFrame !== null &&
          probe.pendingInDomFrame !== null &&
          probe.workspaceFrame !== null)
      )
        return;
      probe.framesAfterSubmit += 1;
      const prompt = probe.submitText.slice(0, 80);
      const chat = document.querySelector(".composer-shell.chat-panel .chat-messages");
      const inDom = Boolean(chat?.textContent.includes(prompt));
      if (probe.pendingInDomFrame === null && inDom) {
        probe.pendingInDomFrame = probe.framesAfterSubmit;
        probe.pendingInDomAt = performance.now();
      }
      // Legible: at least half the prompt's bubble is inside the message
      // list's and the panel's visible boxes, not clipped to a sliver.
      if (
        probe.pendingFrame === null &&
        inDom &&
        performance.now() - probe.submitAt <= ${PENDING_WATCH_MS}
      ) {
        const bubble = [...chat.querySelectorAll(".message.user")].find(
          (message) => message.textContent.includes(prompt),
        );
        if (
          bubble &&
          visibleShare(bubble, [chat, chat.closest(".composer-shell")]) >= 0.5
        ) {
          probe.pendingFrame = probe.framesAfterSubmit;
          probe.pendingAt = performance.now();
        }
      }
      // The workspace layout and the descent start together.
      if (probe.workspaceFrame === null && document.querySelector("main.app.is-workspace")) {
        probe.workspaceFrame = probe.framesAfterSubmit;
        probe.workspaceAt = performance.now();
      }
    };
    // Mutation records are delivered in the task that made the change.
    const savedCheck = () => {
      if (probe.submitAt === null || probe.savedAt !== null) return;
      const saved = document.querySelector(".header-actions .saved");
      if (saved?.textContent.includes("Saved on this device")) {
        probe.savedAt = performance.now();
        performance.mark("orbsie-probe:saved");
      }
    };`;
}

/** Installed before any page script. */
function probeScript({ morph, tasks }) {
  return `(() => {
    const PERFORMED_WORK = 1;
    const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
    const renderers = new Map();
    const probe = (window.__buildProbe = {
      counting: false,
      commits: [],
      longTasks: [],
      animationFrames: [],
      frames: [],
      // When each frame's callback ran: a frame stamped before a click can
      // still draw after it.
      frameCalls: [],
      // When each click reached the page (Playwright's actionability checks
      // take frames before it dispatches one).
      clicks: [],
      records: [],
      morph: {},
      submitAt: null,
      firstVisibleAt: null,
      completeAt: null,
      submitText: null,
      framesAfterSubmit: 0,
      pendingFrame: null,
      pendingAt: null,
      pendingInDomFrame: null,
      pendingInDomAt: null,
      workspaceFrame: null,
      workspaceAt: null,
      savedAt: null,
    });
    ${tasks ? taskMarks() : ""}
    window.__orbsieFormationVisibilityProbe = {};
    // Each streamed record's main-thread cost (see noteRecordCost in store.ts).
    window.__orbsieRecordCostProbe = [];
    ${morph ? "window.__orbsieLookProbe = {};" : ""}
    const nameOf = (fiber) => {
      const type = fiber.type;
      if (!type || typeof type === "string") return null;
      const name =
        type.displayName || type.name || type.render?.displayName ||
        type.render?.name || type.type?.displayName || type.type?.name;
      return name ? name.replace(/\\d+$/, "") : null;
    };
    const isComponent = (fiber) => COMPONENT_TAGS.has(fiber.tag);
    const tally = (fiber, record) => {
      if (!isComponent(fiber)) return;
      const name = nameOf(fiber);
      if (name) record.rendered[name] = (record.rendered[name] ?? 0) + 1;
    };
    const mounted = (fiber, record) => {
      tally(fiber, record);
      for (let child = fiber.child; child; child = child.sibling)
        mounted(child, record);
    };
    const updated = (next, previous, record) => {
      if ((next.flags & PERFORMED_WORK) !== 0) tally(next, record);
      if (next.child === previous.child) return;
      for (let child = next.child; child; child = child.sibling)
        if (child.alternate) updated(child, child.alternate, record);
        else mounted(child, record);
    };
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      renderers,
      supportsFiber: true,
      isDisabled: false,
      inject(internals) {
        const id = renderers.size + 1;
        renderers.set(id, internals);
        return id;
      },
      checkDCE() {},
      onScheduleFiberRoot() {},
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      setStrictMode() {},
      onCommitFiberRoot(id, root) {
        if (!probe.counting) return;
        const renderer = renderers.get(id)?.rendererPackageName ?? String(id);
        const record = { at: performance.now(), renderer, rendered: {} };
        // Only the DOM tree is walked: the app shell lives there.
        if (renderer === "react-dom") {
          const current = root.current;
          if (current.alternate) updated(current, current.alternate, record);
          else mounted(current, record);
        }
        probe.commits.push(record);
      },
    };
    const observe = (type, options, map) => {
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) map(entry);
        }).observe({ type, buffered: true, ...options });
      } catch {}
    };
    observe("longtask", {}, (entry) =>
      probe.longTasks.push({ start: entry.startTime, duration: entry.duration }),
    );
    observe("long-animation-frame", {}, (entry) =>
      probe.animationFrames.push({
        start: entry.startTime,
        duration: entry.duration,
        blocking: entry.blockingDuration,
        scripts: (entry.scripts ?? [])
          .filter((script) => script.duration >= 5)
          .map((script) => ({
            invoker: script.invoker,
            source: (script.sourceFunctionName || "") + " " +
              String(script.sourceURL || "").split("/").pop(),
            duration: Math.round(script.duration),
          })),
      }),
    );
    const formations = (scene) => {
      const found = [];
      scene.traverse((object) => {
        const id = object.userData?.orbsieEntityId;
        if (!id || !object.userData.orbsieNavigationHit) return;
        const glow = object.children.find(
          (child) => child.name === "formation-glow",
        );
        const points = object.children.find((child) => child.isPoints);
        const mesh = object.children.find(
          (child) => child.isMesh && !child.name && child !== glow,
        );
        found.push({ id, group: object, glow, points, mesh });
      });
      return found;
    };
    // The appearance a formation's mesh draws: its geometry, and the version
    // of that geometry's vertex colors, so an in-place recolor counts too.
    const appearanceKey = (mesh) => {
      const geometry = mesh?.geometry;
      if (!geometry) return null;
      return geometry.uuid + ":" + (geometry.getAttribute("color")?.version ?? 0);
    };
    const sampleMorph = (time) => {
      const three = window.__orbsieLookProbe?.webgl?.three?.();
      if (!three?.scene) return;
      for (const { id, group, glow, points, mesh } of formations(three.scene)) {
        const track = (probe.morph[id] ??= { samples: [] });
        const progress = glow?.material?.uniforms?.uFormation?.value;
        const visible = group.visible && (mesh?.visible || points?.visible);
        const geometry = appearanceKey(mesh);
        const last = track.samples.at(-1);
        const sample = [
          Math.round(time),
          typeof progress === "number" ? Math.round(progress * 1000) / 1000 : null,
          visible ? 1 : 0,
          points?.visible ? 1 : 0,
          geometry,
        ];
        // Keep transitions and the frames of a running morph only.
        if (
          !last ||
          last[1] !== sample[1] ||
          last[2] !== sample[2] ||
          last[3] !== sample[3] ||
          last[4] !== sample[4]
        )
          track.samples.push(sample);
      }
    };
    // Each formation's displayed mesh geometry, by entity id.
    probe.geometries = () => {
      const three = window.__orbsieLookProbe?.webgl?.three?.();
      const found = {};
      if (three?.scene)
        for (const { id, mesh } of formations(three.scene))
          found[id] = appearanceKey(mesh);
      return found;
    };
    const frame = (time) => {
      probe.frames.push(time);
      probe.frameCalls.push(performance.now());
      const visible = window.__orbsieFormationVisibilityProbe;
      if (
        probe.submitAt !== null &&
        probe.firstVisibleAt === null &&
        visible &&
        Object.values(visible).some(Boolean)
      )
        probe.firstVisibleAt = performance.now();
      ${tasks ? "pendingCheck();" : ""}
      ${morph ? `if (probe.sampleMorph || (probe.submitAt !== null && (probe.completeAt === null || time < probe.completeAt + ${SETTLE_MS}))) sampleMorph(time);` : ""}
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    document.addEventListener(
      "click",
      () => probe.clicks.push(performance.now()),
      true,
    );
    document.addEventListener(
      "submit",
      (event) => {
        const form = event.target;
        if (!(form instanceof HTMLFormElement) || !form.matches(".prompt-form"))
          return;
        probe.submitAt = performance.now();
        probe.firstVisibleAt = null;
        probe.completeAt = null;
        probe.submitText = form.querySelector("textarea")?.value.trim() || null;
        probe.framesAfterSubmit = 0;
        probe.pendingFrame = null;
        probe.pendingAt = null;
        probe.pendingInDomFrame = null;
        probe.pendingInDomAt = null;
        probe.workspaceFrame = null;
        probe.workspaceAt = null;
        probe.savedAt = null;
        ${tasks ? 'performance.mark("orbsie-probe:submit");' : ""}
        const visible = window.__orbsieFormationVisibilityProbe;
        if (visible) for (const key of Object.keys(visible)) delete visible[key];
      },
      true,
    );
    // Build end: the completion message is shown and the activity pulse gone.
    const watch = () => {
      ${tasks ? "savedCheck();" : ""}
      if (probe.submitAt === null || probe.completeAt !== null) return;
      const pulse = document.querySelector(".authoring-activity-message .pulse-orb");
      if (!pulse && (document.body?.innerText ?? "").includes("Your island is alive!")) {
        probe.completeAt = performance.now();
        ${tasks ? 'performance.mark("orbsie-probe:complete");' : ""}
      }
    };
    const attach = () => {
      if (!document.documentElement || probe.observer) return;
      probe.observer = new MutationObserver(watch);
      probe.observer.observe(document.documentElement, {
        subtree: true, childList: true, characterData: true, attributes: true,
      });
    };
    attach();
    document.addEventListener("DOMContentLoaded", attach, { once: true });
    // Streamed record arrival, from a tee of the generation response.
    const nativeFetch = window.fetch;
    window.fetch = async function (input, init) {
      const response = await nativeFetch.call(this, input, init);
      try {
        const url = new URL(
          typeof input === "string" ? input : input?.url ?? String(input),
          location.href,
        );
        if (url.pathname === "/api/generate" && response.body) {
          const reader = response.clone().body.getReader();
          const decoder = new TextDecoder();
          let pending = "";
          (async () => {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              pending += decoder.decode(value, { stream: true });
              const lines = pending.split("\\n");
              pending = lines.pop() ?? "";
              for (const line of lines)
                if (line.trim()) {
                  let type = "unknown";
                  try {
                    type = JSON.parse(line).type ?? "unknown";
                  } catch {}
                  probe.records.push({ at: performance.now(), type });
                }
            }
          })().catch(() => {});
        }
      } catch {}
      return response;
    };
  })();`;
}

function quantiles(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (q) =>
    sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
  const round = (value) => Math.round(value * 10) / 10;
  return {
    n: sorted.length,
    p50: round(pick(0.5)),
    p95: round(pick(0.95)),
    p99: round(pick(0.99)),
    max: round(sorted.at(-1)),
    over33ms: sorted.filter((value) => value > 33.4).length,
    over50ms: sorted.filter((value) => value > 50).length,
  };
}

function frameStats(frames, from, to) {
  const inside = frames.filter((time) => time >= from && time <= to);
  return quantiles(inside.slice(1).map((time, index) => time - inside[index]));
}

function tasksBetween(tasks, from, to) {
  return tasks.filter(
    ({ start, duration }) => start + duration >= from && start <= to,
  );
}

/**
 * One morph per installed shape: the samples from a progress reset (or the
 * first visible frame) until progress reaches 1. A shape that first shows at
 * full progress without having morphed counts as a pop-in.
 */
function summarizeMorph(track) {
  const segments = [];
  let current;
  let shownBefore = false;
  for (const [at, progress, visible, particles, geometry] of track.samples) {
    if (progress === null) continue;
    const restarted =
      current && progress < current.lastProgress - 1e-6 && visible;
    if (restarted) {
      segments.push(current);
      current = undefined;
    }
    if (!current && visible && progress < 1) {
      current = {
        startAt: at,
        startProgress: progress,
        lastProgress: progress,
        endAt: undefined,
        particleSamples: 0,
        geometries: new Set([geometry]),
      };
    }
    if (current) {
      current.lastProgress = progress;
      if (particles) current.particleSamples += 1;
      current.geometries.add(geometry);
      if (progress >= 1 && current.endAt === undefined) current.endAt = at;
    }
    if (visible && !shownBefore) {
      shownBefore = true;
      if (progress >= 1 && !current)
        segments.push({ popIn: true, startAt: at });
    }
  }
  if (current) segments.push(current);
  return segments.map((segment) =>
    segment.popIn
      ? segment
      : {
          startProgress: segment.startProgress,
          durationMs:
            segment.endAt === undefined
              ? null
              : Math.round(segment.endAt - segment.startAt),
          particleSamples: segment.particleSamples,
        },
  );
}

/** Main-thread tasks only need toplevel; samples add the profiler. */
const TRACE_CATEGORIES = [
  "toplevel",
  "blink.user_timing",
  ...(tracePrefix
    ? ["devtools.timeline", "v8.execute", "disabled-by-default-v8.cpu_profiler"]
    : []),
];

/**
 * The tasks the probe's marks fall in, from a Chromium trace: the submit
 * task, the longest tasks in the second after it, and the save tasks.
 * Durations are wall time, so they include CPU throttling.
 */
function taskSummary(
  trace,
  {
    submitAt,
    pendingFrame,
    pendingAt,
    pendingInDomFrame,
    pendingInDomAt,
    workspaceFrame,
    workspaceAt,
  },
) {
  const events = Array.isArray(trace) ? trace : trace.traceEvents;
  const marks = events.filter(
    (event) =>
      event.cat === "blink.user_timing" &&
      String(event.name).startsWith("orbsie-probe:"),
  );
  const submit = marks.find(({ name }) => name === "orbsie-probe:submit");
  assert(submit, "The trace has no submit mark.");
  const tasks = events
    .filter(
      (event) =>
        event.ph === "X" &&
        event.pid === submit.pid &&
        event.tid === submit.tid &&
        event.name === "ThreadControllerImpl::RunTask",
    )
    .sort((a, b) => a.ts - b.ts);
  // The outermost task that runs at `ts`.
  const taskAt = (ts) => {
    let found;
    for (const task of tasks) {
      if (task.ts > ts) break;
      if (task.ts + task.dur >= ts && (!found || task.dur > found.dur))
        found = task;
    }
    return found;
  };
  const ms = (us) => Math.round(us / 100) / 10;
  const submitTask = taskAt(submit.ts);
  const submitEnd = submitTask ? submitTask.ts + submitTask.dur : submit.ts;
  const afterSubmit = tasks
    .filter(
      (task) =>
        task !== submitTask &&
        task.ts >= submitEnd &&
        task.ts <= submitEnd + AFTER_SUBMIT_MS * 1000,
    )
    .sort((a, b) => b.dur - a.dur)
    .slice(0, 5)
    .map((task) => ({
      afterSubmitMs: ms(task.ts - submit.ts),
      durationMs: ms(task.dur),
    }));
  const saves = new Map();
  for (const { name, ts } of marks) {
    if (name === "orbsie-probe:submit") continue;
    const task = taskAt(ts);
    if (!task) continue;
    const entry = saves.get(task) ?? {
      afterSubmitMs: ms(task.ts - submit.ts),
      durationMs: ms(task.dur),
      completes: 0,
      reads: 0,
      saved: false,
      complete: false,
    };
    if (name === "orbsie-probe:saved") entry.saved = true;
    else if (name === "orbsie-probe:complete") entry.complete = true;
    else if (name === "orbsie-probe:idb-complete") entry.completes += 1;
    else if (name === "orbsie-probe:idb-success") entry.reads += 1;
    saves.set(task, entry);
  }
  const saveTasks = [...saves.values()].sort(
    (a, b) => a.afterSubmitMs - b.afterSubmitMs,
  );
  const longest = (list) =>
    list.length ? Math.max(...list.map(({ durationMs }) => durationMs)) : 0;
  return {
    submitTaskMs: submitTask ? ms(submitTask.dur) : null,
    afterSubmitMaxMs: afterSubmit[0]?.durationMs ?? 0,
    afterSubmit,
    pendingFrame,
    pendingShownMs:
      pendingAt === null ? null : Math.round(pendingAt - submitAt),
    pendingInDomFrame,
    pendingInDomMs:
      pendingInDomAt === null ? null : Math.round(pendingInDomAt - submitAt),
    workspaceFrame,
    workspaceShownMs:
      workspaceAt === null ? null : Math.round(workspaceAt - submitAt),
    savedTaskMs: saveTasks.find(({ saved }) => saved)?.durationMs ?? null,
    // The task that shows the finished build; it holds a save's completion
    // only when the two share a task.
    completionTaskMs:
      saveTasks.find(({ complete }) => complete)?.durationMs ?? null,
    saveCompletionMaxMs: longest(
      saveTasks.filter(({ completes }) => completes > 0),
    ),
    saveReadMaxMs: longest(saveTasks.filter(({ reads }) => reads > 0)),
    saveTasks,
  };
}

async function openPage(browser, label, body) {
  const context = await browser.newContext({
    serviceWorkers: "block",
    ...contexts[label],
  });
  const external = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
      if (url.protocol === "http:" || url.protocol === "https:") {
        external.push(`${request.method()} ${url.origin}${url.pathname}`);
        return route.abort();
      }
      return route.fallback();
    }
    if (
      url.pathname.startsWith("/api/") &&
      (blockedAlways.some((pattern) => pattern.test(url.pathname)) ||
        (!["GET", "HEAD"].includes(request.method()) &&
          blockedWrites.some((pattern) => pattern.test(url.pathname))))
    )
      return route.abort();
    return route.fallback();
  });
  await installFixtureGeneration(context, { fixture });
  if (historyObjects > 0)
    await context.route("**/api/generate", (route) => {
      const request = JSON.parse(route.request().postData() ?? "{}");
      const prompt = String(request.prompt ?? "");
      if (!prompt.startsWith("History fixture:")) return route.fallback();
      return route.fulfill({
        status: 200,
        headers: {
          "content-type": "application/x-ndjson",
          "cache-control": "no-store",
        },
        body: historyStream(request.project, prompt),
      });
    });
  if (body)
    // Registered last, so it runs before the fixture's paced transport.
    await context.route("**/api/generate", (route) => {
      const project = JSON.parse(route.request().postData() ?? "{}").project;
      if (project?.entities?.length) return route.fallback();
      return route.fulfill({
        status: 200,
        headers: {
          "content-type": "application/x-ndjson",
          "cache-control": "no-store",
        },
        body,
      });
    });
  await context.addInitScript({
    content: probeScript({
      morph: morph || historyObjects > 0,
      tasks: taskTiming,
    }),
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 300)));
  return { context, page, external, errors };
}

async function press(locator, touch) {
  if (touch) await locator.tap();
  else await locator.click();
}

/** Waits for a scripted follow-up's message, then for its morphs. */
async function followUp(page, touch, prompt, done) {
  await page.locator("#prompt").fill(prompt);
  const at = await page.evaluate(() => performance.now());
  await page.locator("form.prompt-form").evaluate((form) => form.requestSubmit());
  await page
    .getByText(done, { exact: false })
    .first()
    .waitFor({ timeout: 120000 });
  await page.waitForFunction(
    () => !document.querySelector(".authoring-activity-message .pulse-orb"),
    null,
    { timeout: 60000, polling: 100 },
  );
  await page.waitForTimeout(3000);
  return at;
}

/**
 * When each formation's morph starts after `from` (the first sampled frame
 * whose formation progress falls below 1; every shape has settled before),
 * and when its final shape is installed (the last frame its mesh starts
 * drawing a new geometry, compared with the one it drew at `from`).
 */
function morphStarts(tracks, from, geometries) {
  const starts = [];
  const swaps = [];
  for (const [id, track] of Object.entries(tracks)) {
    const start = track.samples.find(
      ([at, progress, visible]) =>
        at >= from && visible && typeof progress === "number" && progress < 1,
    );
    if (start) starts.push(start[0] - from);
    let swap;
    let previous = geometries[id];
    for (const [at, , , , geometry] of track.samples) {
      if (at >= from && id in geometries && geometry !== previous) swap = at;
      if (at >= from) previous = geometry;
    }
    if (swap !== undefined) swaps.push(swap - from);
  }
  const ascending = (a, b) => a - b;
  return { starts: starts.sort(ascending), swaps: swaps.sort(ascending) };
}

/** Summary of the streamed records' costs (see noteRecordCost in store.ts). */
function recordCostSummary(records) {
  const byType = {};
  for (const { type, ms } of records) (byType[type] ??= []).push(ms);
  return Object.fromEntries(
    Object.entries(byType).map(([type, costs]) => [
      type,
      {
        ...quantiles(costs),
        over8ms: costs.filter((value) => value > 8).length,
        over12ms: costs.filter((value) => value > 12).length,
      },
    ]),
  );
}

/** Invokers of the script that handles a click or tap. */
const CLICK_INVOKER = /click|pointer|touch|mouse/i;

/**
 * Starts sampling morphs, runs `act`, and summarizes the window after it.
 * `click` marks a button press: its task is reported on its own.
 */
async function historyStep(page, cdp, objects, act, { name, click, profile }) {
  const geometries = await page.evaluate(() => {
    const probe = window.__buildProbe;
    probe.morph = {};
    probe.sampleMorph = true;
    return probe.geometries();
  });
  if (profile) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
  }
  const from = await act();
  await page.waitForTimeout(HISTORY_WINDOW_MS);
  if (profile) {
    const { profile: data } = await cdp.send("Profiler.stop");
    await writeFile(`${profile}-${name}.cpuprofile`, JSON.stringify(data));
  }
  const data = await page.evaluate(() => {
    const probe = window.__buildProbe;
    probe.sampleMorph = false;
    return {
      now: performance.now(),
      morph: probe.morph,
      frames: probe.frames,
      frameCalls: probe.frameCalls,
      longTasks: probe.longTasks,
      animationFrames: probe.animationFrames,
      clicks: probe.clicks,
      recordCosts: window.__orbsieRecordCostProbe ?? [],
    };
  });
  // A follow-up's step already waited for its stream, so the window runs
  // until sampling stopped.
  const to = data.now;
  const { starts, swaps } = morphStarts(data.morph, from, geometries);
  const tasks = tasksBetween(data.longTasks, from, to);
  const round = (value) => (value === undefined ? null : Math.round(value));
  // The press's own task: the long animation frame whose script handled the
  // click or tap, else the longest task that started within 100 ms of the
  // press. Neither means the press took under 50 ms.
  let clickTaskMs = null;
  if (click) {
    const pressFrames = tasksBetween(data.animationFrames, from, to).filter(
      ({ scripts }) =>
        scripts.some(({ invoker }) => CLICK_INVOKER.test(invoker ?? "")),
    );
    const pressTasks = pressFrames.length
      ? tasks.filter(({ start, duration }) =>
          pressFrames.some(
            (frame) =>
              start < frame.start + frame.duration &&
              start + duration > frame.start,
          ),
        )
      : tasks.filter(({ start }) => start - from <= 100);
    clickTaskMs = pressTasks.length
      ? Math.round(Math.max(...pressTasks.map(({ duration }) => duration)))
      : 0;
  }
  // Frames drawn after the click reached the page (after the press began for
  // other steps) up to the one that shows the last new appearance (shape or
  // recolor).
  const clickAt = click
    ? data.clicks.find((at) => at >= from && at <= to)
    : undefined;
  const pressAt = clickAt ?? from;
  const framesToLastInstall = swaps.length
    ? data.frames.filter(
        (time, index) =>
          data.frameCalls[index] > pressAt &&
          time <= from + swaps.at(-1) + 0.5,
      ).length
    : null;
  return {
    clickTaskMs,
    clickAfterPressMs: clickAt === undefined ? null : round(clickAt - from),
    framesToLastInstall,
    recordCosts: recordCostSummary(
      data.recordCosts.filter(({ at }) => at >= from && at <= to),
    ),
    objects,
    morphsStarted: starts.length,
    firstMorphStartMs: round(starts[0]),
    lastMorphStartMs: round(starts.at(-1)),
    morphStartSpreadMs: starts.length
      ? Math.round(starts.at(-1) - starts[0])
      : null,
    distinctStartFrames: new Set(starts.map((value) => Math.round(value)))
      .size,
    shapesInstalled: swaps.length,
    firstInstallMs: round(swaps[0]),
    lastInstallMs: round(swaps.at(-1)),
    distinctInstallFrames: new Set(swaps.map((value) => Math.round(value)))
      .size,
    frames: frameStats(data.frames, from, to),
    longTasksOver50ms: tasks.filter(({ duration }) => duration > 50).length,
    longTaskMaxMs: tasks.length
      ? Math.round(Math.max(...tasks.map(({ duration }) => duration)))
      : 0,
    longAnimationFrames: tasksBetween(data.animationFrames, from, to)
      .filter(({ duration }) => duration > 50)
      .map(({ start, duration, blocking, scripts }) => ({
        afterMs: Math.round(start - from),
        durationMs: Math.round(duration),
        blockingMs: Math.round(blocking),
        scripts,
      })),
  };
}

/** Grows the world, recolors it, then measures Undo and Redo of that edit. */
async function measureHistory(page, cdp, touch, profilePrefix) {
  await followUp(page, touch, `${HISTORY_ADD} (${historyObjects})`, HISTORY_ADDED);
  const objects = await page.evaluate(
    () =>
      Object.values(window.__orbsieFormationVisibilityProbe ?? {}).filter(
        Boolean,
      ).length,
  );
  const history = {};
  history.recolor = await historyStep(
    page,
    cdp,
    objects,
    () => followUp(page, touch, HISTORY_RECOLOR, HISTORY_RECOLORED),
    { name: "recolor", profile: profilePrefix },
  );
  for (const [step, name] of [
    ["undo", "Undo last change"],
    ["redo", "Redo last change"],
  ]) {
    const button = page.getByRole("button", { name, exact: true });
    await button.waitFor({ state: "visible", timeout: 30000 });
    await page.waitForFunction(
      (label) =>
        !document.querySelector(`button[aria-label="${label}"]`)?.disabled,
      name,
      { timeout: 30000, polling: 100 },
    );
    history[step] = await historyStep(
      page,
      cdp,
      objects,
      async () => {
        const at = await page.evaluate(() => performance.now());
        await press(button, touch);
        return at;
      },
      {
        name: step,
        click: true,
        profile: profilePrefix,
      },
    );
  }
  return history;
}

async function measureRun(browser, label, run, body) {
  const touch = label === "mobile";
  const { context, page, external, errors } = await openPage(
    browser,
    label,
    body,
  );
  const cdp = await context.newCDPSession(page);
  const result = { viewport: contexts[label].viewport, run };
  let tracing = false;
  try {
    await page.goto(base, { waitUntil: "domcontentloaded" });
    await page
      .locator("main.app[data-renderer-availability=ready]")
      .waitFor({ timeout: 90000 });
    await page.waitForTimeout(2500);
    if (throttle > 1)
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
    await page.waitForTimeout(1000);
    await page.locator("#prompt").fill(FLAGSHIP);
    await page.waitForTimeout(500);
    const profiling = process.env.BUILD_CPU_PROFILE;
    if (profiling) {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
      await cdp.send("Profiler.start");
    }
    if (taskTiming) {
      await browser.startTracing(page, { categories: TRACE_CATEGORIES });
      tracing = true;
    }
    await press(
      page.getByRole("button", { name: "Create", exact: true }),
      touch,
    );
    await page.waitForFunction(
      () => window.__buildProbe.completeAt !== null,
      null,
      {
        timeout: 180000,
        polling: 250,
      },
    );
    await page.waitForTimeout(SETTLE_MS + 250);
    if (profiling) {
      const { profile } = await cdp.send("Profiler.stop");
      await writeFile(
        `${profiling}-${stream}-${label}-${run}.cpuprofile`,
        JSON.stringify(profile),
      );
    }
    const trace = tracing ? await browser.stopTracing() : undefined;
    tracing = false;
    if (trace && tracePrefix)
      await writeFile(`${tracePrefix}-${stream}-${label}-${run}.json`, trace);
    const data = await page.evaluate(() => {
      const probe = window.__buildProbe;
      return {
        submitAt: probe.submitAt,
        pendingFrame: probe.pendingFrame,
        pendingAt: probe.pendingAt,
        pendingInDomFrame: probe.pendingInDomFrame,
        pendingInDomAt: probe.pendingInDomAt,
        workspaceFrame: probe.workspaceFrame,
        workspaceAt: probe.workspaceAt,
        firstVisibleAt: probe.firstVisibleAt,
        completeAt: probe.completeAt,
        frames: probe.frames,
        longTasks: probe.longTasks,
        animationFrames: probe.animationFrames,
        records: probe.records,
        morph: probe.morph,
        visible: { ...window.__orbsieFormationVisibilityProbe },
        recordCosts: window.__orbsieRecordCostProbe ?? [],
      };
    });
    const { submitAt, firstVisibleAt, completeAt } = data;
    // Formation work queued by the last records drains after the completion
    // message; the window runs until their morphs have settled.
    const settledAt = completeAt + SETTLE_MS;
    assert(submitAt !== null, "The build was not submitted.");
    const records = data.records.filter(({ at }) => at >= submitAt);
    const afterSeed = tasksBetween(
      data.longTasks,
      firstVisibleAt ?? submitAt,
      settledAt,
    );
    const building = tasksBetween(data.longTasks, submitAt, settledAt);
    result.build = {
      streamedRecords: records.length,
      firstRecordMs: records.length
        ? Math.round(records[0].at - submitAt)
        : null,
      lastRecordMs: records.length
        ? Math.round(records.at(-1).at - submitAt)
        : null,
      submitToFirstVisibleSeedMs: firstVisibleAt
        ? Math.round(firstVisibleAt - submitAt)
        : null,
      submitToCompleteMs: Math.round(completeAt - submitAt),
      visibleObjects: Object.values(data.visible).filter(Boolean).length,
      recordCosts: recordCostSummary(
        data.recordCosts.filter(({ at }) => at >= submitAt && at <= settledAt),
      ),
      frames: frameStats(data.frames, submitAt, settledAt),
      framesAfterFirstSeed: firstVisibleAt
        ? frameStats(data.frames, firstVisibleAt, settledAt)
        : null,
      longTasks: {
        whileBuilding: building.map(({ start, duration }) => ({
          afterSubmitMs: Math.round(start - submitAt),
          durationMs: Math.round(duration),
        })),
        afterFirstSeedOver50ms: afterSeed.filter(
          ({ duration }) => duration > 50,
        ).length,
        afterFirstSeedMax: afterSeed.length
          ? Math.round(Math.max(...afterSeed.map(({ duration }) => duration)))
          : 0,
        whileBuildingMax: building.length
          ? Math.round(Math.max(...building.map(({ duration }) => duration)))
          : 0,
      },
      longAnimationFrames: tasksBetween(
        data.animationFrames,
        submitAt,
        settledAt,
      )
        .filter(({ duration }) => duration > 50)
        .map(({ start, duration, blocking, scripts }) => ({
          afterSubmitMs: Math.round(start - submitAt),
          durationMs: Math.round(duration),
          blockingMs: Math.round(blocking),
          scripts,
        })),
    };
    if (trace)
      result.build.tasks = taskSummary(JSON.parse(trace.toString()), data);
    if (morph)
      result.build.morph = Object.fromEntries(
        Object.entries(data.morph).map(([id, track]) => [
          id,
          summarizeMorph(track),
        ]),
      );

    if (historyObjects > 0)
      result.history = await measureHistory(
        page,
        cdp,
        touch,
        process.env.BUILD_HISTORY_CPU_PROFILE &&
          `${process.env.BUILD_HISTORY_CPU_PROFILE}-${label}-${run}`,
      );

    if (playSeconds > 0) {
      await page.waitForTimeout(1500);
      await press(
        page.locator(".play-toolbar button", { hasText: /^Play/ }),
        touch,
      );
      await page.waitForTimeout(1500);
      const from = await page.evaluate(() => {
        const probe = window.__buildProbe;
        probe.commits = [];
        probe.counting = true;
        return performance.now();
      });
      // Hold forward so the player moves, collides and scores.
      await page.keyboard.down("ArrowUp");
      await page.waitForTimeout(playSeconds * 1000);
      await page.keyboard.up("ArrowUp");
      const play = await page.evaluate(() => {
        const probe = window.__buildProbe;
        probe.counting = false;
        return {
          to: performance.now(),
          commits: probe.commits,
          frames: probe.frames,
          playing: document.querySelector(".play-toolbar")?.textContent ?? "",
        };
      });
      const seconds = (play.to - from) / 1000;
      const dom = play.commits.filter(
        ({ renderer }) => renderer === "react-dom",
      );
      const shell = dom.filter(({ rendered }) => rendered.Orbsie);
      const rendered = {};
      for (const commit of dom)
        for (const [name, count] of Object.entries(commit.rendered))
          rendered[name] = (rendered[name] ?? 0) + count;
      result.play = {
        seconds: Math.round(seconds * 10) / 10,
        reactDomCommits: dom.length,
        sceneCommits: play.commits.length - dom.length,
        shellCommits: shell.length,
        shellCommitsPerSecond: Math.round((shell.length / seconds) * 100) / 100,
        namedComponents: Object.keys(rendered).length > 0,
        topRendered: Object.fromEntries(
          Object.entries(rendered)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 12),
        ),
        frames: frameStats(play.frames, from, play.to),
      };
    }
  } finally {
    if (tracing) await browser.stopTracing().catch(() => undefined);
    result.external = external;
    result.pageErrors = errors;
    await context.close();
  }
  return result;
}

const body = stream === "burst" ? await burstBody() : undefined;
const browser = await chromium.launch({ headless: true, args: browserArgs });
const report = {
  base,
  stream,
  fixture,
  throttle,
  renderer: rendererKind,
  measuredAt: new Date().toISOString(),
  viewports: {},
};
try {
  for (const label of viewports) {
    assert(contexts[label], `Unknown viewport ${label}`);
    const results = [];
    for (let run = 1; run <= runs; run++) {
      const result = await measureRun(browser, label, run, body);
      results.push(result);
      const { build: b } = result;
      console.error(
        `${stream} ${label} run ${run}: after-seed tasks >50ms ${b.longTasks.afterFirstSeedOver50ms} (max ${b.longTasks.afterFirstSeedMax} ms), building max task ${b.longTasks.whileBuildingMax} ms, frame max ${b.frames?.max} ms` +
          (b.tasks
            ? `, submit task ${b.tasks.submitTaskMs} ms (prompt legible in frame ${b.tasks.pendingFrame} at ${b.tasks.pendingShownMs} ms, in the DOM in frame ${b.tasks.pendingInDomFrame} at ${b.tasks.pendingInDomMs} ms, workspace in frame ${b.tasks.workspaceFrame} at ${b.tasks.workspaceShownMs} ms), next 1 s max task ${b.tasks.afterSubmitMaxMs} ms, saved task ${b.tasks.savedTaskMs} ms, completion task ${b.tasks.completionTaskMs} ms, save completion max ${b.tasks.saveCompletionMaxMs} ms, save read max ${b.tasks.saveReadMaxMs} ms`
            : "") +
          (result.play
            ? `, play shell commits ${result.play.shellCommits} in ${result.play.seconds}s`
            : "") +
          (result.history
            ? Object.entries(result.history)
                .map(
                  ([step, h]) =>
                    `, ${step}: ${h.morphsStarted}/${h.objects} morphs from ${h.firstMorphStartMs} to ${h.lastMorphStartMs} ms (${h.distinctStartFrames} frames), ${h.shapesInstalled} shapes installed from ${h.firstInstallMs} to ${h.lastInstallMs} ms (${h.distinctInstallFrames} frames, ${h.framesToLastInstall} frames after the click)` +
                    (h.clickTaskMs !== null
                      ? `, click task ${h.clickTaskMs} ms`
                      : "") +
                    (h.recordCosts.set_material
                      ? `, set_material records max ${h.recordCosts.set_material.max} ms (${h.recordCosts.set_material.over12ms} over 12 ms)`
                      : "") +
                    `, max task ${h.longTaskMaxMs} ms, frame max ${h.frames?.max} ms`,
                )
                .join("")
            : ""),
      );
    }
    const builds = results.map(({ build: b }) => b);
    report.viewports[label] = {
      summary: {
        runs: results.length,
        runsWithAfterSeedTaskOver50ms: builds.filter(
          (b) => b.longTasks.afterFirstSeedOver50ms > 0,
        ).length,
        afterSeedTaskMaxMs: builds.map((b) => b.longTasks.afterFirstSeedMax),
        buildingTaskMaxMs: builds.map((b) => b.longTasks.whileBuildingMax),
        runsWithBuildingTaskOver100ms: builds.filter(
          (b) => b.longTasks.whileBuildingMax > 100,
        ).length,
        buildFrameMaxMs: builds.map((b) => b.frames?.max ?? null),
        buildFrameP99Ms: builds.map((b) => b.frames?.p99 ?? null),
        submitToCompleteMs: builds.map((b) => b.submitToCompleteMs),
        visibleObjects: builds.map((b) => b.visibleObjects),
        ...(taskTiming && {
          tasks: {
            submitTaskMs: builds.map((b) => b.tasks?.submitTaskMs ?? null),
            runsWithSubmitTaskOver50ms: builds.filter(
              (b) => (b.tasks?.submitTaskMs ?? 0) > 50,
            ).length,
            pendingFrame: builds.map((b) => b.tasks?.pendingFrame ?? null),
            pendingShownMs: builds.map((b) => b.tasks?.pendingShownMs ?? null),
            pendingInDomFrame: builds.map(
              (b) => b.tasks?.pendingInDomFrame ?? null,
            ),
            pendingInDomMs: builds.map((b) => b.tasks?.pendingInDomMs ?? null),
            workspaceShownMs: builds.map(
              (b) => b.tasks?.workspaceShownMs ?? null,
            ),
            afterSubmitMaxMs: builds.map(
              (b) => b.tasks?.afterSubmitMaxMs ?? null,
            ),
            savedTaskMs: builds.map((b) => b.tasks?.savedTaskMs ?? null),
            completionTaskMs: builds.map(
              (b) => b.tasks?.completionTaskMs ?? null,
            ),
            saveCompletionMaxMs: builds.map(
              (b) => b.tasks?.saveCompletionMaxMs ?? null,
            ),
            runsWithSaveCompletionOver25ms: builds.filter(
              (b) => (b.tasks?.saveCompletionMaxMs ?? 0) > 25,
            ).length,
            saveReadMaxMs: builds.map((b) => b.tasks?.saveReadMaxMs ?? null),
          },
        }),
        playShellCommitsPerSecond: results.map(
          (result) => result.play?.shellCommitsPerSecond ?? null,
        ),
        history: results.map((result) => result.history ?? null),
        pageErrors: results.reduce(
          (total, result) => total + result.pageErrors.length,
          0,
        ),
        external: results.reduce(
          (total, result) => total + result.external.length,
          0,
        ),
      },
      runs: results,
    };
  }
} finally {
  await browser.close();
}
if (process.env.BUILD_OUT)
  await writeFile(process.env.BUILD_OUT, JSON.stringify(report, null, 2));
console.log(
  JSON.stringify(
    Object.fromEntries(
      Object.entries(report.viewports).map(([label, { summary }]) => [
        label,
        summary,
      ]),
    ),
    null,
    2,
  ),
);
