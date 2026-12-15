/**
 * Measures how much of the editor re-renders during everyday interactions,
 * on fixture generation only (no model calls).
 *
 * Usage:
 *   TEST_URL=http://127.0.0.1:3691 node scripts/measure-shell-commits.mjs
 *
 * Options (environment):
 * - SHELL_VIEWPORTS=desktop,mobile  1440x900 and 390x844 (touch, DPR 2).
 * - SHELL_THROTTLE=4                CDP CPU throttling rate after load.
 * - SHELL_RENDERER=gpu|swiftshader  GL backend for headless Chromium.
 * - SHELL_OUT=path.json             also write the full report there.
 * - SHELL_CPU_PROFILE=path-prefix    save V8 CPU profiles of the build and
 *                                   of the Back to planet click.
 *
 * Scenarios, each with counters reset before it starts:
 * - typing-landing / typing-workspace: 20 characters typed in the composer;
 * - build: the fixture island, from Create to the finished world;
 * - edit: select an object in the finder, then a scoped "Change this" edit;
 * - play-edit: Play, then Edit;
 * - back-to-planet: the Back to planet click.
 *
 * A minimal React DevTools hook counts commits per renderer and which
 * components rendered in each commit. Components under World (and every
 * react-three-fiber commit) count as the world; everything else counts as
 * the app shell. Component names need an unmangled build, and render
 * durations need a profiling build, so measure twice:
 * - `next build --profile --no-mangling` for names and React render time;
 * - plain `next build` for long tasks, frames and event timings.
 * Commit counts do not depend on the build flavour.
 *
 * Each summary also lists the commits inside every long task over 50 ms
 * (longTaskCommits) and, on an unmangled build, the hooks whose state
 * changed for each whole-shell render (fullShellReasons), by hook position.
 *
 * Requests to model, publication, account, cloud-write and non-loopback
 * endpoints are aborted.
 */
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { installFixtureGeneration } from "./fixture-generation.mjs";

const base = process.env.TEST_URL ?? "http://127.0.0.1:3691";
const viewports = (process.env.SHELL_VIEWPORTS ?? "desktop,mobile")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);
const throttle = Number(process.env.SHELL_THROTTLE ?? 4);
const rendererKind = process.env.SHELL_RENDERER ?? "gpu";
const FLAGSHIP =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";
const EDIT = "Make this a giant pink mushroom";
const TYPED = "a mossy little cove!"; // 20 characters
assert.equal(TYPED.length, 20);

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

/** Installed before any page script so React finds the hook. */
function probeScript() {
  return `(() => {
    const PERFORMED_WORK = 1;
    const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
    const renderers = new Map();
    const probe = (window.__shellProbe = {
      enabled: false,
      commits: [],
      longTasks: [],
      frames: [],
      events: [],
      animationFrames: [],
      records: [],
      submitAt: null,
      firstVisibleAt: null,
    });
    window.__orbsieFormationVisibilityProbe = {};
    const nameOf = (fiber) => {
      const type = fiber.type;
      if (!type || typeof type === "string") return null;
      const name =
        type.displayName || type.name || type.render?.displayName ||
        type.render?.name || type.type?.displayName || type.type?.name;
      return name ? name.replace(/\\d+$/, "") : null;
    };
    const isComponent = (fiber) => COMPONENT_TAGS.has(fiber.tag);
    const brief = (value) =>
      value === undefined || value === null
        ? String(value)
        : typeof value === "function"
          ? "function"
          : Array.isArray(value)
            ? "array(" + value.length + ")"
            : typeof value === "object"
              ? "object"
              : JSON.stringify(value).slice(0, 48);
    const isEffect = (state) =>
      state !== null && typeof state === "object" && "create" in state &&
      "tag" in state;
    const isMemo = (state) =>
      Array.isArray(state) && state.length === 2 &&
      (state[1] === null || Array.isArray(state[1]));
    const isPlain = (value) =>
      value !== null && typeof value === "object" &&
      Object.getPrototypeOf(value) === Object.prototype;
    // Why the shell rendered: the hooks whose state changed, by position.
    // A shallow-selected object lists its changed keys; memo and effect
    // hooks are consequences, so they are left out.
    const changedHooks = (next, previous) => {
      const changes = [];
      let a = next.memoizedState;
      let b = previous.memoizedState;
      for (let index = 0; a && b; index++, a = a.next, b = b.next) {
        const x = a.memoizedState;
        const y = b.memoizedState;
        if (Object.is(x, y) || isEffect(x) || isMemo(x)) continue;
        if (isPlain(x) && isPlain(y))
          changes.push(
            "#" + index + "{" +
              Object.keys(x).filter((key) => !Object.is(x[key], y[key])).join(",") +
              "}",
          );
        else changes.push("#" + index + " " + brief(y) + " -> " + brief(x));
      }
      return changes;
    };
    const tally = (fiber, world, record) => {
      if (!isComponent(fiber)) return;
      const name = nameOf(fiber);
      if (!name) return;
      const bucket = world ? record.world : record.shell;
      bucket[name] = (bucket[name] ?? 0) + 1;
      if (name === "Orbsie" && !world && fiber.alternate)
        record.orbsieWhy = changedHooks(fiber, fiber.alternate);
    };
    const enters = (fiber, world) =>
      world || (isComponent(fiber) && nameOf(fiber) === "World");
    const mounted = (fiber, world, record) => {
      const inner = enters(fiber, world);
      tally(fiber, inner, record);
      for (let child = fiber.child; child; child = child.sibling)
        mounted(child, inner, record);
    };
    const updated = (next, previous, world, record) => {
      const inner = enters(next, world);
      if ((next.flags & PERFORMED_WORK) !== 0) tally(next, inner, record);
      if (next.child === previous.child) return;
      for (let child = next.child; child; child = child.sibling)
        if (child.alternate) updated(child, child.alternate, inner, record);
        else mounted(child, inner, record);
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
        if (!probe.enabled) return;
        const renderer = renderers.get(id)?.rendererPackageName ?? String(id);
        const current = root.current;
        const record = {
          at: performance.now(),
          renderer,
          shell: {},
          world: {},
          renderMs:
            typeof current.actualDuration === "number"
              ? current.actualDuration
              : null,
        };
        const world = renderer !== "react-dom";
        if (current.alternate) updated(current, current.alternate, world, record);
        else mounted(current, world, record);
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
        renderStart: entry.renderStart,
        styleAndLayoutStart: entry.styleAndLayoutStart,
        scripts: (entry.scripts ?? []).map((script) => ({
          invoker: script.invoker,
          duration: Math.round(script.duration),
          forcedStyleAndLayout: Math.round(script.forcedStyleAndLayoutDuration),
        })),
      }),
    );
    observe("event", { durationThreshold: 16 }, (entry) =>
      probe.events.push({
        name: entry.name,
        start: entry.startTime,
        processingStart: entry.processingStart,
        processingEnd: entry.processingEnd,
        duration: entry.duration,
      }),
    );
    const frame = (time) => {
      probe.frames.push(time);
      const visible = window.__orbsieFormationVisibilityProbe;
      if (
        probe.submitAt !== null &&
        probe.firstVisibleAt === null &&
        visible &&
        Object.values(visible).some(Boolean)
      )
        probe.firstVisibleAt = performance.now();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    document.addEventListener(
      "submit",
      () => {
        probe.submitAt = performance.now();
        probe.firstVisibleAt = null;
        const visible = window.__orbsieFormationVisibilityProbe;
        if (visible) for (const key of Object.keys(visible)) delete visible[key];
      },
      true,
    );
    // Count streamed scene records from a tee of the generation response.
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
  };
}

function addCounts(target, source) {
  for (const [name, count] of Object.entries(source))
    target[name] = (target[name] ?? 0) + count;
  return target;
}

function sortCounts(counts) {
  return Object.fromEntries(
    Object.entries(counts).sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
    ),
  );
}

const sumRenderMs = (commits) => {
  const values = commits
    .map(({ renderMs }) => renderMs)
    .filter((value) => typeof value === "number");
  return values.length
    ? Math.round(values.reduce((total, value) => total + value, 0) * 10) / 10
    : null;
};

/**
 * The React commits that finished inside each long task over 50 ms, so a
 * long task can be put down to the shell, the world, or neither. Render
 * times need a profiling build.
 */
function longTaskCommits(data, from, to) {
  return data.longTasks
    .filter(
      ({ start, duration }) =>
        duration > 50 && start + duration >= from && start <= to,
    )
    .map(({ start, duration }) => {
      const inside = data.commits.filter(
        ({ at }) => at >= start && at <= start + duration,
      );
      const dom = inside.filter(({ renderer }) => renderer === "react-dom");
      const scene = inside.filter(({ renderer }) => renderer !== "react-dom");
      const shell = dom.filter(({ shell }) => Object.keys(shell).length);
      return {
        startMs: Math.round(start - from),
        durationMs: Math.round(duration),
        shellCommits: shell.length,
        fullShellCommits: dom.filter(({ shell }) => shell.Orbsie).length,
        shellRenderMs: sumRenderMs(shell),
        domRenderMs: sumRenderMs(dom),
        sceneCommits: scene.length,
        sceneRenderMs: sumRenderMs(scene),
      };
    });
}

/** Summarizes probe data between two performance.now() marks. */
function summarize(data, from, to, { perUnit, unitName } = {}) {
  const commits = data.commits.filter(({ at }) => at >= from && at <= to);
  const dom = commits.filter(({ renderer }) => renderer === "react-dom");
  const scene = commits.filter(({ renderer }) => renderer !== "react-dom");
  const shellCommits = dom.filter(({ shell }) => Object.keys(shell).length);
  const fullShellCommits = dom.filter(({ shell }) => shell.Orbsie);
  const shellRenders = {};
  const worldRenders = {};
  for (const commit of dom) {
    addCounts(shellRenders, commit.shell);
    addCounts(worldRenders, commit.world);
  }
  const sceneRenders = {};
  for (const commit of scene) addCounts(sceneRenders, commit.world);
  const renderMs = dom
    .map(({ renderMs }) => renderMs)
    .filter((value) => typeof value === "number");
  const shellRenderMs = shellCommits
    .map(({ renderMs }) => renderMs)
    .filter((value) => typeof value === "number");
  const frames = data.frames.filter((time) => time >= from && time <= to);
  const intervals = frames.slice(1).map((time, index) => time - frames[index]);
  const longTasks = data.longTasks.filter(
    ({ start, duration }) => start + duration >= from && start <= to,
  );
  const animationFrames = data.animationFrames.filter(
    ({ start, duration }) => start + duration >= from && start <= to,
  );
  const result = {
    windowMs: Math.round(to - from),
    commits: {
      reactDom: dom.length,
      reactThreeFiber: scene.length,
      shell: shellCommits.length,
      fullShell: fullShellCommits.length,
    },
    renderMs: {
      allDomCommits: quantiles(renderMs),
      shellCommits: quantiles(shellRenderMs),
    },
    renders: {
      shell: sortCounts(shellRenders),
      world: sortCounts(worldRenders),
      scene: sortCounts(sceneRenders),
    },
    longTasks: {
      count: longTasks.length,
      over50ms: longTasks.filter(({ duration }) => duration > 50).length,
      max: longTasks.length
        ? Math.max(...longTasks.map(({ duration }) => Math.round(duration)))
        : 0,
      durations: longTasks.map(({ duration }) => Math.round(duration)),
    },
    longAnimationFrames: {
      count: animationFrames.length,
      max: animationFrames.length
        ? Math.max(
            ...animationFrames.map(({ duration }) => Math.round(duration)),
          )
        : 0,
    },
    frames: quantiles(intervals),
    longTaskCommits: longTaskCommits(data, from, to),
    // Needs component names (an unmangled build).
    fullShellReasons: fullShellCommits.map(({ at, orbsieWhy }) => ({
      atMs: Math.round(at - from),
      hooks: orbsieWhy ?? [],
    })),
  };
  if (perUnit) {
    result.perUnit = {
      unit: unitName,
      units: perUnit,
      reactDomCommits: +(dom.length / perUnit).toFixed(2),
      shellCommits: +(shellCommits.length / perUnit).toFixed(2),
      fullShellCommits: +(fullShellCommits.length / perUnit).toFixed(2),
      shellRenders: Object.fromEntries(
        Object.entries(sortCounts(shellRenders)).map(([name, count]) => [
          name,
          +(count / perUnit).toFixed(2),
        ]),
      ),
    };
  }
  return result;
}

async function openPage(browser, label) {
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
  await installFixtureGeneration(context);
  await context.addInitScript({ content: probeScript() });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 300)));
  return { context, page, external, errors };
}

const now = (page) => page.evaluate(() => performance.now());
const start = (page) =>
  page.evaluate(() => {
    window.__shellProbe.enabled = true;
    return performance.now();
  });
const collect = (page) =>
  page.evaluate(() => {
    const probe = window.__shellProbe;
    probe.enabled = false;
    const data = {
      commits: probe.commits,
      longTasks: probe.longTasks,
      animationFrames: probe.animationFrames,
      events: probe.events,
      frames: probe.frames,
      records: probe.records,
      submitAt: probe.submitAt,
      firstVisibleAt: probe.firstVisibleAt,
    };
    probe.commits = [];
    probe.frames = [];
    probe.records = [];
    return data;
  });

async function press(page, locator, touch) {
  if (touch) await locator.tap();
  else await locator.click();
}

async function typeTwenty(page, touch) {
  const prompt = page.locator("#prompt");
  await press(page, prompt, touch);
  await page.waitForTimeout(600);
  const from = await start(page);
  for (const character of TYPED) {
    await page.keyboard.type(character);
    await page.waitForTimeout(90);
  }
  await page.waitForTimeout(700);
  const to = await now(page);
  const data = await collect(page);
  assert.equal(await prompt.inputValue(), TYPED);
  await prompt.fill("");
  return summarize(data, from, to, {
    perUnit: TYPED.length,
    unitName: "keystroke",
  });
}

async function waitForBuildEnd(page, text, timeout) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout });
  await page
    .locator(".authoring-activity-message .pulse-orb")
    .first()
    .waitFor({ state: "detached", timeout: 30000 })
    .catch(() => {});
}

async function measureViewport(browser, label) {
  const touch = label === "mobile";
  const { context, page, external, errors } = await openPage(browser, label);
  const cdp = await context.newCDPSession(page);
  const result = { viewport: contexts[label].viewport, throttle };
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page
    .locator("main.app[data-renderer-availability=ready]")
    .waitFor({ timeout: 90000 });
  await page.waitForTimeout(2500);
  if (throttle > 1)
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  await page.waitForTimeout(1000);

  result.typingLanding = await typeTwenty(page, touch);

  // Build: Create to the finished island.
  {
    const prompt = page.locator("#prompt");
    await prompt.fill(FLAGSHIP);
    await page.waitForTimeout(500);
    const profiling = process.env.SHELL_CPU_PROFILE;
    if (profiling) {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 250 });
      await cdp.send("Profiler.start");
    }
    const from = await start(page);
    await press(
      page,
      page.getByRole("button", { name: "Create", exact: true }),
      touch,
    );
    await waitForBuildEnd(page, "Your island is alive!", 180000);
    await page.waitForTimeout(1000);
    const to = await now(page);
    const data = await collect(page);
    if (profiling) {
      const { profile } = await cdp.send("Profiler.stop");
      await writeFile(
        `${profiling}-${label}.cpuprofile`,
        JSON.stringify(profile),
      );
    }
    const records = data.records.filter(({ at }) => at >= from);
    const sceneOps = records.filter(({ type }) =>
      ["reserve_entity", "set_geometry", "set_game", "update_entity"].includes(
        type,
      ),
    ).length;
    const lastRecord = records.at(-1)?.at ?? to;
    result.build = summarize(data, from, to, {
      perUnit: records.length || 1,
      unitName: "streamed record",
    });
    result.build.streamedRecords = records.length;
    result.build.sceneOperations = sceneOps;
    result.build.recordTypes = records.reduce((counts, { type }) => {
      counts[type] = (counts[type] ?? 0) + 1;
      return counts;
    }, {});
    result.build.submitToFirstVisibleSeedMs =
      data.firstVisibleAt && data.submitAt
        ? Math.round(data.firstVisibleAt - data.submitAt)
        : null;
    // The Create click and the long tasks before the first seed, by start.
    const createClick = data.events.find(
      ({ start, name }) => name === "click" && start >= from && start <= to,
    );
    result.build.createClick = createClick
      ? {
          processingMs: Math.round(
            createClick.processingEnd - createClick.processingStart,
          ),
          durationMs: Math.round(createClick.duration),
        }
      : null;
    result.build.longTaskStarts = data.longTasks
      .filter(({ start }) => start >= from && start <= to)
      .map(({ start, duration }) => ({
        afterSubmitMs: Math.round(start - (data.submitAt ?? from)),
        durationMs: Math.round(duration),
      }));
    if (data.firstVisibleAt) {
      result.build.afterFirstSeed = summarize(data, data.firstVisibleAt, to);
      result.build.streaming = summarize(
        data,
        data.firstVisibleAt,
        lastRecord,
        {
          perUnit:
            records.filter(({ at }) => at >= data.firstVisibleAt).length || 1,
          unitName: "streamed record",
        },
      );
    }
  }
  await page.waitForTimeout(2000);

  result.typingWorkspace = await typeTwenty(page, touch);
  await page.waitForTimeout(800);

  // Select an object in the finder, then send a scoped edit.
  {
    const from = await start(page);
    await press(
      page,
      page.getByRole("button", { name: "Show objects", exact: true }),
      touch,
    );
    await page.waitForTimeout(600);
    await press(
      page,
      page
        .locator("#object-finder")
        .getByRole("button", { name: /Friendly tree/ })
        .first(),
      touch,
    );
    await page.waitForTimeout(1200);
    const selectedAt = await now(page);
    const prompt = page.locator("#prompt");
    await prompt.fill(EDIT);
    await press(
      page,
      page.getByRole("button", { name: "Change this", exact: true }),
      touch,
    );
    await page
      .getByText("Done. I kept the rest", { exact: false })
      .first()
      .waitFor({ timeout: 60000 });
    await page.waitForTimeout(1000);
    const to = await now(page);
    const data = await collect(page);
    result.selectAndEdit = {
      select: summarize(data, from, selectedAt),
      edit: summarize(data, selectedAt, to),
      total: summarize(data, from, to),
    };
  }
  await page.waitForTimeout(800);

  // Play, then Edit.
  {
    const clear = page.getByRole("button", { name: "Clear selected object" });
    if (await clear.isVisible().catch(() => false))
      await press(page, clear, touch);
    await page.waitForTimeout(800);
    const from = await start(page);
    await press(
      page,
      page.locator(".play-toolbar button", { hasText: /^Play/ }),
      touch,
    );
    await page.waitForTimeout(1500);
    const playedAt = await now(page);
    await press(
      page,
      page.locator(".play-toolbar button", { hasText: "Edit" }),
      touch,
    );
    await page.waitForTimeout(1200);
    const to = await now(page);
    const data = await collect(page);
    result.playEdit = {
      play: summarize(data, from, playedAt),
      edit: summarize(data, playedAt, to),
      total: summarize(data, from, to),
    };
  }
  await page.waitForTimeout(1000);

  // Back to planet.
  {
    const button = page.getByRole("button", { name: /Back to planet/ });
    const profiling = process.env.SHELL_CPU_PROFILE;
    if (profiling) {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
      await cdp.send("Profiler.start");
    }
    const from = await start(page);
    await press(page, button, touch);
    await page.waitForTimeout(2500);
    const to = await now(page);
    const data = await collect(page);
    if (profiling) {
      const { profile } = await cdp.send("Profiler.stop");
      await writeFile(
        `${profiling}-${label}-back-to-planet.cpuprofile`,
        JSON.stringify(profile),
      );
    }
    const events = data.events.filter(
      ({ start, name }) =>
        start >= from &&
        start <= to &&
        [
          "click",
          "pointerup",
          "pointerdown",
          "touchend",
          "touchstart",
        ].includes(name),
    );
    const click = events.find(({ name }) => name === "click");
    result.backToPlanet = summarize(data, from, to);
    result.backToPlanet.events = events.map((event) => ({
      name: event.name,
      processingMs: Math.round(event.processingEnd - event.processingStart),
      durationMs: Math.round(event.duration),
    }));
    result.backToPlanet.clickProcessingMs = click
      ? Math.round(click.processingEnd - click.processingStart)
      : null;
    result.backToPlanet.clickToNextPaintMs = click
      ? Math.round(click.duration)
      : null;
    const clickFrame = click
      ? data.animationFrames.find(
          ({ start, duration }) =>
            start <= click.processingStart &&
            start + duration >= click.processingEnd,
        )
      : undefined;
    result.backToPlanet.clickAnimationFrame = clickFrame
      ? {
          durationMs: Math.round(clickFrame.duration),
          blockingMs: Math.round(clickFrame.blocking),
          renderMs: Math.round(
            clickFrame.start + clickFrame.duration - clickFrame.renderStart,
          ),
          scripts: clickFrame.scripts,
        }
      : "under 50 ms (no long animation frame)";
    result.backToPlanet.clickTaskMs = click
      ? Math.round(
          Math.max(
            click.processingEnd - click.processingStart,
            ...data.longTasks
              .filter(
                ({ start, duration }) =>
                  start <= click.processingStart + 1 &&
                  start + duration >= click.processingStart,
              )
              .map(({ duration }) => duration),
          ),
        )
      : null;
  }
  result.external = external;
  result.pageErrors = errors;
  await context.close();
  return result;
}

const browser = await chromium.launch({ headless: true, args: browserArgs });
const report = {
  base,
  renderer: rendererKind,
  throttle,
  measuredAt: new Date().toISOString(),
  viewports: {},
};
try {
  for (const label of viewports) {
    assert(contexts[label], `Unknown viewport ${label}`);
    report.viewports[label] = await measureViewport(browser, label);
  }
} finally {
  await browser.close();
}
if (process.env.SHELL_OUT)
  await writeFile(process.env.SHELL_OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
