import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { chromium, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPromptStore } from "../src/components/shell/prompt-store";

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
window.shellFixture = {
  openWorkspace() {
    useOrb.setState({ project, phase: "editing", selected: undefined, saved: true });
  },
  /** Streams entities into the open world like a build does. */
  streamEntities(count) {
    for (let index = 0; index < count; index++) {
      const current = useOrb.getState().project;
      useOrb.setState({
        project: {
          ...current,
          entities: [...current.entities, entity("streamed-" + index, "Streamed " + index, index + 2)],
        },
      });
    }
  },
  select(id) {
    useOrb.setState({ selected: id });
  },
  /** Moves an entity, like a scene operation that changes geometry. */
  moveEntity(id) {
    const current = useOrb.getState().project;
    useOrb.setState({
      project: {
        ...current,
        entities: current.entities.map((item) =>
          item.id === id ? { ...item, position: [item.position[0] + 1, 0, 0] } : item,
        ),
      },
    });
  },
  setActivity(message) {
    const current = useOrb.getState();
    useOrb.setState({
      authoringActivity: [
        ...current.authoringActivity,
        {
          id: "activity-" + current.authoringActivity.length,
          runId: "run",
          projectId: current.project.id,
          revision: current.project.revision,
          kind: "applied",
          message,
          at: Date.now(),
        },
      ],
    });
  },
  state() {
    const { project, selected } = useOrb.getState();
    return { entities: project.entities.length, selected };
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
        function World({ onRendererReady }) {
          useEffect(() => onRendererReady?.("webgl"), [onRendererReady]);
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
    await prompt.fill("");
    expect(
      await page
        .getByRole("button", { name: "Create", exact: true })
        .isEnabled(),
    ).toBe(false);
  });
});
