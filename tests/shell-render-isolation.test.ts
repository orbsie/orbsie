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
    };
    cameraControlsHost?: Element | null;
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
import { blankProject } from "./src/lib/protocol";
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
    define: { "process.env.NODE_ENV": '"production"' },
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
});
