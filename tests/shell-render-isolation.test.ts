import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { chromium, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createElementSlot } from "../src/components/shell/element-slot";
import { createPromptStore } from "../src/components/shell/prompt-store";
import {
  keepUnchanged,
  savedWhenIdleOf,
  type OrbState,
} from "../src/components/shell/shell-state";

declare global {
  interface Window {
    renderCounter: {
      start: () => void;
      stop: () => Record<string, number>;
    };
    shellFixture: {
      openWorkspace: () => void;
      startBuild: (text: string, entityId?: string) => void;
      operation: (index: number) => void;
      saveDuringBuild: () => void;
      finishBuild: () => void;
      openCampaign: (built?: boolean) => void;
      playUpdate: (index: number) => void;
      setGameScore: (score: number) => void;
      winLevel: () => void;
      finishNextLevel: () => void;
    };
    cameraControlsHost?: Element | null;
    orb: {
      getState: () => Record<string, any>;
      setState: (state: Record<string, unknown>) => void;
    };
    reportRenderer: (renderer: "webgl" | "software") => void;
  }
}

const root = fileURLToPath(new URL("..", import.meta.url));
const origin = "https://orbsie-shell-fixture.test";

describe("prompt store", () => {
  it("applies values and updaters and notifies only on change", () => {
    const store = createPromptStore();
    let notified = 0;
    const unsubscribe = store.subscribe(() => notified++);
    store.set("a mossy cove");
    store.set((previous) => `${previous}!`);
    expect(store.get()).toBe("a mossy cove!");
    expect(notified).toBe(2);
    store.set("a mossy cove!");
    store.set((previous) => previous);
    expect(notified).toBe(2);
    unsubscribe();
    store.set("");
    expect(notified).toBe(2);
    expect(store.get()).toBe("");
  });

  it("lets a listener unsubscribe while being notified", () => {
    const store = createPromptStore();
    const calls: string[] = [];
    const first = store.subscribe(() => {
      calls.push("first");
      first();
    });
    store.subscribe(() => calls.push("second"));
    store.set("one");
    store.set("two");
    expect(calls).toEqual(["first", "second", "second"]);
  });
});

/**
 * Counts which components render in each React commit, like the measurement
 * script. It must exist before React loads, so it runs as a classic script.
 */
const renderCounter = `
(() => {
  const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
  const renders = {};
  let enabled = false;
  const nameOf = (fiber) => {
    const type = fiber.type;
    if (!type || typeof type === "string") return null;
    return type.displayName || type.name || type.render?.displayName ||
      type.render?.name || type.type?.displayName || type.type?.name || null;
  };
  const count = (fiber) => {
    if (!COMPONENT_TAGS.has(fiber.tag)) return;
    const name = nameOf(fiber);
    if (name) renders[name] = (renders[name] ?? 0) + 1;
  };
  const mounted = (fiber) => {
    count(fiber);
    for (let child = fiber.child; child; child = child.sibling) mounted(child);
  };
  const updated = (next, previous) => {
    if ((next.flags & 1) !== 0) count(next);
    if (next.child === previous.child) return;
    for (let child = next.child; child; child = child.sibling)
      if (child.alternate) updated(child, child.alternate);
      else mounted(child);
  };
  let renderers = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    isDisabled: false,
    inject: () => ++renderers,
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    setStrictMode() {},
    onCommitFiberRoot(_, root) {
      if (!enabled) return;
      const current = root.current;
      if (current.alternate) updated(current, current.alternate);
      else mounted(current);
    },
  };
  window.renderCounter = {
    start() {
      for (const key of Object.keys(renders)) delete renders[key];
      enabled = true;
    },
    stop() {
      enabled = false;
      return { ...renders };
    },
  };
})();
`;

/** The editor shell with a stand-in World that reports a ready renderer. */
const fixture = `
import { createRoot } from "react-dom/client";
import Orbsie from "./src/components/orbsie";
import { GameSession } from "./src/lib/game-session";
import { blankProject, projectSchema } from "./src/lib/protocol";
import { useOrb } from "./src/lib/store";

const entity = (id, label, index) => ({
  id, label, stage: "ready", position: [index, 0, 0],
  scale: [1, 1, 1], color: "#83a66d",
  geometry: { kind: "rock", detail: "coarse" },
});
const project = {
  ...blankProject(),
  id: "shell-render-fixture",
  title: "Shell render fixture",
  revision: 1,
  entities: [entity("tree", "Friendly tree", 0), entity("rock", "Grey rock", 1)],
  messages: [
    { role: "user", text: "Make a little garden." },
    { role: "assistant", text: "The garden is ready." },
  ],
};
const activity = (state, kind, message) => ({
  id: "activity-" + state.authoringActivity.length,
  runId: "run",
  projectId: state.project.id,
  revision: state.project.revision,
  kind,
  message,
  at: Date.now(),
});
window.shellFixture = {
  openWorkspace() {
    useOrb.setState({ project, phase: "editing", selected: undefined, saved: true });
  },
  /** Starts a scoped build the way run() does. */
  startBuild(text, entityId) {
    const state = useOrb.getState();
    useOrb.setState({
      building: true,
      saved: false,
      authoringActivity: [activity(state, "waiting", "Waiting for a response…")],
      project: {
        ...state.project,
        messages: [...state.project.messages, { role: "user", text, entityId }],
      },
    });
  },
  /** One streamed scene operation, with a creation update like run() sends. */
  operation(index) {
    const state = useOrb.getState();
    const next = {
      ...state.project,
      revision: state.project.revision + 1,
      entities: [
        ...state.project.entities.map((item) =>
          item.id === "tree" ? { ...item, label: "Friendly tree " + index } : item,
        ),
        entity("streamed-" + index, "Streamed " + index, index + 2),
      ],
    };
    useOrb.setState({ project: next });
    useOrb.setState({
      authoringActivity: [
        ...state.authoringActivity,
        activity({ ...state, project: next }, "constructing", "Placed seed " + index + "."),
      ],
    });
  },
  /** A build saves as it ends, before it stops building. */
  saveDuringBuild() {
    const state = useOrb.getState();
    useOrb.setState({ saved: true, recovered: state.project, drafts: [state.project] });
    useOrb.setState({ saved: false });
    useOrb.setState({ saved: true, recovered: { ...state.project }, drafts: [{ ...state.project }] });
  },
  finishBuild() {
    const state = useOrb.getState();
    useOrb.setState({
      building: false,
      saved: true,
      authoringActivity: [
        ...state.authoringActivity,
        activity(state, "completed", "Generation complete."),
      ],
    });
  },
};
/** A two-level campaign whose first level plays in the editor. */
const crystal = (id) => ({
  id, label: id, stage: "ready", position: [0, 0.5, -1.5],
  scale: [1, 1, 1], color: "#cc6633", geometry: { kind: "crystal" },
});
const campaign = projectSchema.parse({
  ...blankProject(),
  id: "shell-campaign-fixture",
  title: "Lantern voyage",
  revision: 2,
  entities: [crystal("ferry")],
  game: {
    spawn: [0, 0.45, 0],
    rules: [{
      id: "board",
      trigger: { type: "click", entityId: "ferry" },
      actions: [{ type: "add_score", amount: 10 }, { type: "win" }],
    }],
  },
  campaign: {
    manifest: {
      version: 1,
      startLevelId: "harbor",
      levels: [
        { id: "harbor", label: "Lantern Harbor" },
        { id: "tower", label: "Lantern Tower" },
      ],
      transitions: [{ id: "passage", fromLevelId: "harbor", toLevelId: "tower" }],
      finishLevelIds: ["tower"],
      carry: { score: true, moduleIds: [] },
    },
    levels: [],
  },
});
const towerLevel = {
  id: "tower",
  revision: 1,
  scene: {
    entities: [crystal("door")],
    environment: blankProject().environment,
    game: { rules: [{
      id: "open",
      trigger: { type: "click", entityId: "door" },
      actions: [{ type: "win" }],
    }] },
  },
};
const withTower = (project) => projectSchema.parse({
  ...project,
  revision: project.revision + 1,
  campaign: { ...project.campaign, levels: [towerLevel] },
});
Object.assign(window.shellFixture, {
  openCampaign(built = true) {
    localStorage.clear();
    useOrb.setState({
      project: built ? withTower(campaign) : campaign, phase: "editing",
      selected: undefined, saved: true, playing: false,
      campaignPlayback: undefined,
    });
  },
  /** Wins the playing level the way the world's game frame does. */
  winLevel() {
    const view = useOrb.getState().campaignPlayback;
    const session = new GameSession();
    session.sync(view.project.id, view.project.game, 0, view.entry, view.checkpoint);
    session.queueClick("ferry");
    view.onWin(session.advance(1 / 60));
  },
  /** The next level's build lands while its intermission is open. */
  finishNextLevel() {
    useOrb.setState({ project: withTower(useOrb.getState().project) });
  },
  /** Play-time store updates that nothing in the shell shows. */
  playUpdate(index) {
    useOrb.setState({ score: index % 2 ? ["ferry"] : [] });
    useOrb.setState((state) => ({
      ruleRestartCount: state.ruleRestartCount + 1,
    }));
  },
  setGameScore(score) {
    useOrb.setState({ gameScore: score });
  },
});
window.orb = useOrb;
createRoot(document.getElementById("root")).render(<Orbsie />);
`;

/** Replaces the WebGL world with a memoized stand-in. */
const worldStub: Plugin = {
  name: "world-stub",
  setup(builder) {
    builder.onResolve({ filter: /^\.\/world$/ }, () => ({
      path: "world-stub",
      namespace: "world-stub",
    }));
    builder.onLoad({ filter: /.*/, namespace: "world-stub" }, () => ({
      contents: `
        import { memo, useEffect } from "react";
        function World({ onRendererReady, cameraControlsHost }) {
          useEffect(() => onRendererReady?.("webgl"), [onRendererReady]);
          useEffect(() => {
            window.reportRenderer = onRendererReady;
          }, [onRendererReady]);
          useEffect(() => {
            window.cameraControlsHost = cameraControlsHost;
          }, [cameraControlsHost]);
          return <canvas />;
        }
        export default memo(World);
      `,
      loader: "tsx",
      resolveDir: root,
    }));
  },
};

async function bundleFixture() {
  const result = await build({
    stdin: { contents: fixture, loader: "tsx", resolveDir: root },
    bundle: true,
    write: false,
    outdir: "/shell-fixture-out",
    format: "esm",
    jsx: "automatic",
    keepNames: true,
    // Next inlines these values when it builds the browser bundle.
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env.NEXT_PUBLIC_ORBSIE_BUILD_ID": "undefined",
    },
    plugins: [worldStub],
    logLevel: "silent",
  });
  const output = (extension: string) =>
    result.outputFiles.find((file) => file.path.endsWith(extension))?.text ??
    "";
  return { js: output(".js"), css: output(".css") };
}

describe("shell state helpers", () => {
  it("keeps the current object when nothing changed", () => {
    const current = { enabled: true, remaining: 3, limit: 3 };
    expect(keepUnchanged(current, { ...current })).toBe(current);
    const fewer = { enabled: true, remaining: 2, limit: 3 };
    expect(keepUnchanged(current, fewer)).toBe(fewer);
    const more = { ...current, offline: false };
    expect(keepUnchanged(current, more)).toBe(more);
  });

  it("reports a world saved only once its build has ended", () => {
    const state = (saved: boolean, building: boolean) =>
      ({ saved, building }) as OrbState;
    expect(savedWhenIdleOf(state(true, false))).toBe(true);
    expect(savedWhenIdleOf(state(true, true))).toBe(false);
    expect(savedWhenIdleOf(state(false, false))).toBe(false);
  });

  it("notifies an element slot's listeners only when the element changes", () => {
    const slot = createElementSlot<Element>();
    const element = {} as Element;
    let notified = 0;
    slot.subscribe(() => notified++);
    slot.set(element);
    slot.set(element);
    expect(slot.get()).toBe(element);
    slot.set(null);
    expect(slot.get()).toBeNull();
    expect(notified).toBe(2);
  });
});

describe("editor shell render isolation in a browser", () => {
  let close: () => Promise<void>;
  let page: Page;
  const renders = async (action: () => Promise<unknown>) => {
    await page.evaluate(() => window.renderCounter.start());
    await action();
    await page.waitForTimeout(150);
    return page.evaluate(() => window.renderCounter.stop());
  };

  beforeAll(async () => {
    const { js, css } = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    close = () => browser.close();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: "block",
    });
    const files: Record<
      string,
      { contentType?: string; body?: string; json?: unknown }
    > = {
      "/": {
        contentType: "text/html",
        body: `<!doctype html><link rel="stylesheet" href="/fixture.css"><script>${renderCounter}</script><div id="root"></div><script type="module" src="/fixture.js"></script>`,
      },
      "/fixture.js": { contentType: "text/javascript", body: js },
      "/fixture.css": { contentType: "text/css", body: css },
      "/api/config": { json: { accounts: false } },
      "/api/trial": { json: { enabled: true, remaining: 3, limit: 3 } },
    };
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const file = files[url.pathname];
      return file ? route.fulfill(file) : route.fulfill({ status: 404 });
    });
    page = await context.newPage();
    await page.goto(origin);
    await page.locator("#prompt").waitFor();
    await page.locator("main.app[data-renderer-availability=ready]").waitFor();
  }, 120000);

  afterAll(async () => {
    await close?.();
  });

  it("re-renders only the composer while typing on the landing", async () => {
    const prompt = page.locator("#prompt");
    await prompt.click();
    const counts = await renders(async () => {
      for (const character of "a mossy little cove!")
        await page.keyboard.type(character);
    });
    expect(await prompt.inputValue()).toBe("a mossy little cove!");
    expect(counts.Orbsie ?? 0).toBe(0);
    expect(counts.World ?? 0).toBe(0);
    expect(counts.ComposerPrompt).toBe(20);
    // The submit button follows the draft.
    await expect
      .poll(() =>
        page.getByRole("button", { name: "Create", exact: true }).isEnabled(),
      )
      .toBe(true);
    // Typing in the middle keeps the caret where the character went.
    await prompt.press("Home");
    for (let step = 0; step < 8; step++) await prompt.press("ArrowRight");
    await page.keyboard.type("big ");
    expect(await prompt.inputValue()).toBe("a mossy big little cove!");
    expect(
      await prompt.evaluate((element: HTMLTextAreaElement) => [
        element.selectionStart,
        element.selectionEnd,
        document.activeElement === element,
      ]),
    ).toEqual([12, 12, true]);
    await prompt.fill("");
    expect(
      await page
        .getByRole("button", { name: "Create", exact: true })
        .isEnabled(),
    ).toBe(false);
  });
  it("opens the workspace in one shell render and gives the world its camera controls", async () => {
    expect(await page.evaluate(() => window.cameraControlsHost)).toBeNull();
    const opened = await renders(() =>
      page.evaluate(() => window.shellFixture.openWorkspace()),
    );
    expect(opened.Orbsie).toBe(1);
    expect(opened.World).toBe(1);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.cameraControlsHost instanceof HTMLElement &&
            window.cameraControlsHost ===
              document.querySelector(".editor-camera-slot"),
        ),
      )
      .toBe(true);
  });
  it("streams a build into the chat, object list and chips without rendering the shell", async () => {
    await page.evaluate(() => window.shellFixture.openWorkspace());
    await page
      .getByRole("button", { name: "Show objects", exact: true })
      .click();
    const rows = page.locator(".object-list button");
    await expect.poll(() => rows.count()).toBe(2);
    await page.evaluate(() =>
      window.shellFixture.startBuild("Make the tree taller.", "tree"),
    );
    await expect
      .poll(() =>
        page.locator(".message.user .entity-chip").last().textContent(),
      )
      .toBe("Friendly tree");
    const counts = await renders(async () => {
      for (let index = 0; index < 12; index++) {
        await page.evaluate(
          (index) => window.shellFixture.operation(index),
          index,
        );
        await page.waitForTimeout(16);
      }
    });
    expect(counts.Orbsie ?? 0).toBe(0);
    expect(counts.ComposerPrompt ?? 0).toBe(0);
    expect(counts.ObjectFinder).toBeGreaterThan(0);
    await expect.poll(() => rows.count()).toBe(14);
    expect(
      await page.locator(".authoring-activity-latest p").textContent(),
    ).toBe("Placed seed 11.");
    expect(
      await page.locator(".message.user .entity-chip").last().textContent(),
    ).toBe("Friendly tree 11");
    // Saving as the build ends updates the save label, not the shell.
    const saved = page.locator(".header-actions .saved");
    expect(await saved.textContent()).toBe("Local draft");
    const saves = await renders(() =>
      page.evaluate(() => window.shellFixture.saveDuringBuild()),
    );
    expect(saves.Orbsie ?? 0).toBe(0);
    expect(await saved.textContent()).toBe("Saved on this device");
    // The end of a build renders the shell, which shows its result.
    const finished = await renders(() =>
      page.evaluate(() => window.shellFixture.finishBuild()),
    );
    expect(finished.Orbsie).toBeGreaterThan(0);
    expect(
      await page.locator(".authoring-activity-latest p").textContent(),
    ).toBe("Generation complete.");
  });
  it("plays a campaign without rendering the shell for store updates it does not show", async () => {
    await page.evaluate(() => window.shellFixture.openCampaign());
    const playButton = page.locator(".play-toolbar button", {
      hasText: /^Play/,
    });
    const level = page.locator("[data-campaign-level]");
    await playButton.click();
    // Playback publishes its level through the hook, not the store.
    await expect.poll(() => level.textContent()).toBe("Lantern Harbor");
    const counts = await renders(async () => {
      for (let index = 0; index < 12; index++) {
        await page.evaluate(
          (index) => window.shellFixture.playUpdate(index),
          index,
        );
        await page.waitForTimeout(16);
      }
    });
    expect(counts.Orbsie ?? 0).toBe(0);
    // The score the HUD shows still renders it, once.
    const scored = await renders(() =>
      page.evaluate(() => window.shellFixture.setGameScore(10)),
    );
    expect(scored.Orbsie).toBe(1);
    expect(await page.locator(".game-hud strong").textContent()).toBe("10");
    expect(await level.textContent()).toBe("Lantern Harbor");
    // Leaving play hides the level; playing again shows it at once.
    await page.locator(".play-toolbar button", { hasText: /^Edit/ }).click();
    await expect.poll(() => level.count()).toBe(0);
    await playButton.click();
    await expect.poll(() => level.textContent()).toBe("Lantern Harbor");
  });
  it("shows campaign progress that changes without a store field the shell reads", async () => {
    await page.locator(".play-toolbar button", { hasText: /^Edit/ }).click();
    await page.evaluate(() => window.shellFixture.openCampaign(false));
    await page.locator(".play-toolbar button", { hasText: /^Play/ }).click();
    const level = page.locator("[data-campaign-level]");
    await expect.poll(() => level.textContent()).toBe("Lantern Harbor");
    await page.evaluate(() => window.shellFixture.winLevel());
    const result = page.locator(".win-card");
    await expect
      .poll(() => result.locator("h2").textContent())
      .toBe("Lantern Harbor complete");
    const proceed = result.getByRole("button", {
      name: "Continue to Lantern Tower",
    });
    expect(await proceed.count()).toBe(0);
    // Readiness lives in playback progress only; the hook renders the shell.
    await page.evaluate(() => window.shellFixture.finishNextLevel());
    await expect.poll(() => proceed.count()).toBe(1);
  });
});

describe("editor shell outcomes in a browser", () => {
  let close: () => Promise<void>;
  let page: Page;
  const generateRequests: { path: string; body: Record<string, unknown> }[] =
    [];
  const status = () => page.locator("#shell-status").textContent();
  /** Ends the build the fixture started with a terminal line. */
  const endBuild = (
    kind: string,
    message: string,
    extra: { error?: string; notice?: string; reply?: string } = {},
  ) =>
    page.evaluate(
      ({ kind, message, extra }) => {
        const state = window.orb.getState();
        window.orb.setState({
          building: false,
          error: extra.error ?? "",
          notice: extra.notice ?? "",
          project: extra.reply
            ? {
                ...state.project,
                messages: [
                  ...state.project.messages,
                  { role: "assistant", text: extra.reply },
                ],
              }
            : state.project,
          authoringActivity: [
            ...state.authoringActivity,
            {
              id: `activity-${state.authoringActivity.length}-${kind}`,
              runId: "run",
              projectId: state.project.id,
              revision: state.project.revision,
              kind,
              message,
              at: Date.now(),
            },
          ],
        });
      },
      { kind, message, extra },
    );
  /** Milliseconds from a store change until the editor's result card shows. */
  const resultCardAfter = (state: Record<string, unknown>) =>
    page.evaluate(
      (state) =>
        new Promise<number>((resolve) => {
          const started = performance.now();
          const observer = new MutationObserver(() => {
            if (!document.querySelector(".win-card")) return;
            observer.disconnect();
            resolve(performance.now() - started);
          });
          observer.observe(document.body, { childList: true, subtree: true });
          window.orb.setState(state);
        }),
      state,
    );

  beforeAll(async () => {
    const { js, css } = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    close = () => browser.close();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: "block",
    });
    const files: Record<
      string,
      { contentType?: string; body?: string; json?: unknown }
    > = {
      "/": {
        contentType: "text/html",
        body: `<!doctype html><link rel="stylesheet" href="/fixture.css"><script>${renderCounter}</script><div id="root"></div><script type="module" src="/fixture.js"></script>`,
      },
      "/fixture.js": { contentType: "text/javascript", body: js },
      "/fixture.css": { contentType: "text/css", body: css },
      // Free generation that supports campaigns, as a deployment offers it.
      "/api/config": {
        json: {
          accounts: false,
          freeGenerationProvider: "openai",
          freeGenerationModel: "gpt-5-mini",
        },
      },
      "/api/trial": { json: { enabled: true, remaining: 3, limit: 3 } },
    };
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (
        request.method() === "POST" &&
        url.pathname.startsWith("/api/generate")
      ) {
        generateRequests.push({
          path: url.pathname,
          body: request.postDataJSON(),
        });
        // The free service is busy and changes nothing.
        return route.fulfill({
          status: 503,
          json: {
            error:
              "The free AI provider is busy and didn't start your build. Your prompt wasn't counted; try again in a moment or connect a provider.",
            code: "FREE_PROVIDER_UNAVAILABLE",
          },
        });
      }
      const file = files[url.pathname];
      return file ? route.fulfill(file) : route.fulfill({ status: 404 });
    });
    page = await context.newPage();
    await page.goto(origin);
    await page.locator("#prompt").waitFor();
    await page.locator("main.app[data-renderer-availability=ready]").waitFor();
  }, 120000);

  afterAll(async () => {
    await close?.();
  });

  it("keeps a campaign the busy free service refused in the composer and offers a connection", async () => {
    const request = "A three-level lantern quest";
    const prompt = page.locator("#prompt");
    await prompt.fill(request);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    const toast = page.locator(".toast.error");
    await toast.waitFor();
    expect(generateRequests.map(({ path }) => path)).toContain(
      "/api/generate/campaign",
    );
    expect(await prompt.inputValue()).toBe(request);
    await toast.getByRole("button", { name: "Connect provider" }).click();
    await page.locator("dialog.modal").waitFor();
    await page.keyboard.press("Escape");
    await expect.poll(() => page.locator("dialog.modal[open]").count()).toBe(0);
  });

  it("speaks an outcome the toast already speaks only once", async () => {
    await page.evaluate(() => window.shellFixture.openWorkspace());
    await page.evaluate(() =>
      window.orb.setState({
        error: "",
        notice: "",
        generationRecovery: undefined,
      }),
    );
    await page.evaluate(() =>
      window.shellFixture.startBuild("Make the tree taller.", "tree"),
    );
    await expect.poll(status).toBe("Working on your change…");
    // The failure is the toast's alert; the status region does not repeat it.
    const stalled =
      "The build stopped sending updates. Your last working scene is safe.";
    await endBuild("failed", stalled, { error: stalled });
    await expect
      .poll(() => page.locator(".toast[role=alert]").textContent())
      .toContain(stalled);
    await page.waitForTimeout(200);
    expect(await status()).not.toContain(stalled);
    // Dismissing the toast later does not bring the line back.
    await page.evaluate(() => window.orb.setState({ error: "" }));
    await page.waitForTimeout(200);
    expect(await status()).not.toContain(stalled);

    // A line no toast speaks is announced.
    await page.evaluate(() =>
      window.shellFixture.startBuild("Make the rock bigger.", "rock"),
    );
    await expect.poll(status).toBe("Working on your change…");
    await endBuild("failed", "Your daily free prompts are used up.");
    await expect.poll(status).toBe("Your daily free prompts are used up.");

    // A notice's toast is a status region that arrives with its text and
    // may go unheard, so the outcome it repeats is still announced here.
    await page.evaluate(() =>
      window.shellFixture.startBuild("Make the tree blue.", "tree"),
    );
    await expect.poll(status).toBe("Working on your change…");
    const stopped = "Stopped. Kept 1 finished object.";
    await endBuild("cancelled", stopped, {
      notice: stopped,
      reply: "The tree is blue.",
    });
    await expect.poll(status).toBe(`${stopped} The tree is blue.`);
    await page.evaluate(() => window.shellFixture.startBuild("Stop.", "tree"));
    await expect.poll(status).toBe("Working on your change…");
    const nothing = "Stopped before anything was finished.";
    await endBuild("cancelled", nothing, { notice: nothing });
    await expect.poll(status).toBe(nothing);
    await page.evaluate(() => window.orb.setState({ notice: "" }));
  });

  it("puts the user's request, not the continuation, in the composer for Edit request and still continues", async () => {
    await page.evaluate(() => window.shellFixture.openWorkspace());
    const request = "Make the tree taller";
    const continuation = `Continue this request from the recovered world. Preserve completed objects and finish only what remains: ${request}`;
    await page.evaluate((continuation) => {
      const state = window.orb.getState();
      window.orb.setState({
        selected: "tree",
        error: "The change moved an object the request did not ask to move.",
        generationRecovery: {
          projectId: state.project.id,
          prompt: continuation,
          selected: "tree",
          checkpoint: state.project,
          editRequest: true,
        },
      });
    }, continuation);
    await page
      .locator(".toast")
      .getByRole("button", { name: "Edit request" })
      .click();
    const prompt = page.locator("#prompt");
    expect(await prompt.inputValue()).toBe(request);
    // Sending the request, as it is, still sends the build's continuation.
    // A stand-in for the store's run records what the shell sends.
    type Recorder = { sentRuns: string[]; storeRun: unknown };
    await page.evaluate(() => {
      const recorder = window as unknown as Recorder;
      recorder.sentRuns = [];
      recorder.storeRun = window.orb.getState().run;
      window.orb.setState({
        run: async (instruction: string) => {
          recorder.sentRuns.push(instruction);
        },
      });
    });
    await prompt.focus();
    await page.keyboard.press("Enter");
    await expect
      .poll(() => page.evaluate(() => (window as unknown as Recorder).sentRuns))
      .toEqual([continuation]);
    await page.evaluate(() =>
      window.orb.setState({ run: (window as unknown as Recorder).storeRun }),
    );
  });

  it("sends a refilled edit of a stopped kept request as its continuation, unscoped, and keeps it after a failure", async () => {
    await page.evaluate(() => window.shellFixture.openWorkspace());
    const request = "Build a harbor market with a fountain";
    const edited = `Continue this request from the kept objects. Preserve completed objects and finish only what remains: ${request}`;
    const prompt = page.locator("#prompt");
    await prompt.fill("");
    // An edited continuation stopped before it finished anything, as stop()
    // leaves it, with a kept object selected afterwards.
    await page.evaluate((edited) => {
      const state = window.orb.getState();
      window.orb.setState({
        selected: "tree",
        error: "",
        notice: "Stopped before anything was finished.",
        generationErrorCode: undefined,
        generationRecovery: {
          projectId: state.project.id,
          prompt: edited,
          checkpoint: state.project,
          keptFinished: 2,
        },
        stoppedAttempt: {
          runId: "stopped-edit",
          projectId: state.project.id,
          prompt: edited,
          project: state.project,
        },
      });
    }, edited);
    await expect.poll(() => prompt.inputValue()).toBe(request);

    // Enter sends the edited continuation, not the bare request, and the
    // selection does not scope it to one object.
    const sent = generateRequests.length;
    await prompt.focus();
    await page.keyboard.press("Enter");
    await expect
      .poll(() => generateRequests.length, { timeout: 15_000 })
      .toBe(sent + 1);
    expect(generateRequests[sent].path).toBe("/api/generate");
    expect(generateRequests[sent].body.prompt).toBe(edited);
    expect(generateRequests[sent].body.selected).toBeUndefined();

    // The busy free service changed nothing: the request comes back, and
    // the toast still continues the kept objects.
    await page
      .locator(".toast.error")
      .getByRole("button", { name: "Continue building" })
      .waitFor({ timeout: 10_000 });
    await expect.poll(() => prompt.inputValue()).toBe(request);
    expect(
      await page.evaluate(() => {
        const { generationRecovery } = window.orb.getState();
        return {
          prompt: generationRecovery?.prompt,
          selected: generationRecovery?.selected,
          keptFinished: generationRecovery?.keptFinished,
        };
      }),
    ).toEqual({ prompt: edited, selected: undefined, keptFinished: 2 });

    await prompt.fill("");
    await page.evaluate(() =>
      window.orb.setState({
        error: "",
        notice: "",
        selected: undefined,
        generationErrorCode: undefined,
        generationRecovery: undefined,
        failedAuthoringAttempt: undefined,
        stoppedAttempt: undefined,
      }),
    );
  }, 30_000);

  it("shows a win's card after its burst, and at once where no burst is drawn", async () => {
    await page.evaluate(() => {
      window.shellFixture.openWorkspace();
      const state = window.orb.getState();
      window.orb.setState({
        project: {
          ...state.project,
          game: { spawn: [0, 0.45, 0], rules: [] },
        },
        playing: true,
        won: false,
        lost: false,
      });
    });
    const winCard = resultCardAfter({ won: true });
    await page.waitForTimeout(100);
    expect(await page.locator(".win-card").count()).toBe(0);
    expect(await winCard).toBeGreaterThanOrEqual(750);
    await page.evaluate(() => {
      const state = window.orb.getState();
      window.orb.setState({ won: false, reset: state.reset + 1 });
    });
    await expect.poll(() => page.locator(".win-card").count()).toBe(0);
    // The software renderer draws no burst, so nothing waits for one.
    await page.evaluate(() => window.reportRenderer("software"));
    expect(await resultCardAfter({ won: true })).toBeLessThan(400);
    await page.evaluate(() => {
      const state = window.orb.getState();
      window.orb.setState({
        won: false,
        playing: false,
        reset: state.reset + 1,
      });
      window.reportRenderer("webgl");
    });
  });
});
