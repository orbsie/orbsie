import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { blankProject, projectSchema } from "../src/lib/protocol";
import { WIN_RESULT_CARD_DELAY_MS } from "../src/lib/use-result-card-reveal";

declare global {
  interface Window {
    playerStore: {
      getState: () => { reset: number };
      setState: (state: Record<string, unknown>) => void;
    };
    rendererMode?: "webgl" | "software";
    /** Milliseconds from a store change until the result card appeared. */
    resultCardAfter: (state: Record<string, unknown>) => Promise<number>;
  }
}

const root = fileURLToPath(new URL("..", import.meta.url));
const origin = "https://orbsie-player-fixture.test";

/** Replaces the standalone player's WebGL world with a ready stand-in. */
const worldStub: Plugin = {
  name: "player-world-stub",
  setup(builder) {
    builder.onResolve({ filter: /^\.\.\/components\/world$/ }, () => ({
      path: "player-world-stub",
      namespace: "player-world-stub",
    }));
    builder.onLoad({ filter: /.*/, namespace: "player-world-stub" }, () => ({
      contents: `
        import { memo, useEffect } from "react";
        import { useOrb } from "./src/lib/store";
        window.playerStore = useOrb;
        window.resultCardAfter = (state) =>
          new Promise((resolve) => {
            const started = performance.now();
            const observer = new MutationObserver(() => {
              if (!document.querySelector(".win")) return;
              observer.disconnect();
              resolve(performance.now() - started);
            });
            observer.observe(document.body, { childList: true, subtree: true });
            useOrb.setState(state);
          });
        function World({ onRendererReady, onRendererFallback, onReady }) {
          useEffect(() => {
            const mode = window.rendererMode ?? "webgl";
            if (mode === "software") onRendererFallback?.("WebGL is unavailable.");
            onRendererReady?.(mode);
            onReady?.();
          }, []);
          return <canvas />;
        }
        export default memo(World);
      `,
      loader: "tsx",
      resolveDir: root,
    }));
  },
};

async function bundlePlayer() {
  const result = await build({
    stdin: {
      contents: `import "./src/player/main.tsx";`,
      loader: "tsx",
      resolveDir: root,
    },
    bundle: true,
    write: false,
    outdir: "/player-fixture-out",
    format: "esm",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [worldStub],
    logLevel: "silent",
  });
  const output = (extension: string) =>
    result.outputFiles.find((file) => file.path.endsWith(extension))?.text ??
    "";
  return { js: output(".js"), css: output(".css") };
}

const project = projectSchema.parse({
  ...blankProject(),
  id: "player-result-fixture",
  title: "Crystal run",
  revision: 1,
  entities: [
    {
      id: "crystal",
      label: "Crystal",
      stage: "ready",
      position: [0, 0.5, -2],
      scale: [1, 1, 1],
      color: "#cc6633",
      geometry: { kind: "crystal" },
    },
  ],
  game: { spawn: [0, 0.45, 0], rules: [] },
});

describe("standalone player result card in a browser", () => {
  let browser: Browser;
  let bundle: { js: string; css: string };

  async function openPlayer(rendererMode: "webgl" | "software") {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      serviceWorkers: "block",
    });
    const files: Record<string, { contentType: string; body: string }> = {
      "/": {
        contentType: "text/html",
        body: `<!doctype html><link rel="stylesheet" href="/runtime.css"><script>window.rendererMode = ${JSON.stringify(rendererMode)};</script><div id="root"></div><script type="module" src="/runtime.js"></script>`,
      },
      "/runtime.js": { contentType: "text/javascript", body: bundle.js },
      "/runtime.css": { contentType: "text/css", body: bundle.css },
      "/project.json": {
        contentType: "application/json",
        body: JSON.stringify(project),
      },
    };
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const file = files[url.pathname];
      return file ? route.fulfill(file) : route.fulfill({ status: 404 });
    });
    const page = await context.newPage();
    await page.goto(`${origin}/?autoplay=1`);
    await page.locator("main[data-ready=true]").waitFor();
    return page;
  }
  const resultCardAfter = (page: Page, state: Record<string, unknown>) =>
    page.evaluate((state) => window.resultCardAfter(state), state);
  const playAgain = async (page: Page) => {
    await page.getByRole("button", { name: "Play again" }).click();
    await expect.poll(() => page.locator(".win").count()).toBe(0);
  };

  beforeAll(async () => {
    bundle = await bundlePlayer();
    browser = await chromium.launch({ headless: true });
  }, 120000);

  afterAll(async () => {
    await browser?.close();
  });

  it("shows a win's card after its burst and a loss's card at once", async () => {
    const page = await openPlayer("webgl");
    // The win hides the controls at once; its card waits for the burst.
    const winCard = resultCardAfter(page, { won: true });
    await expect.poll(() => page.locator("footer").count()).toBe(0);
    expect(await page.locator(".win").count()).toBe(0);
    expect(await winCard).toBeGreaterThanOrEqual(WIN_RESULT_CARD_DELAY_MS - 50);
    // Focus moves to the card's action when the card appears.
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.textContent))
      .toBe("Play again");

    // Play again forgets the reveal, so the next win waits again.
    await playAgain(page);
    expect(await resultCardAfter(page, { won: true })).toBeGreaterThanOrEqual(
      WIN_RESULT_CARD_DELAY_MS - 50,
    );
    await playAgain(page);

    // A win that is reset before its card appears never shows it.
    await page.evaluate(() => window.playerStore.setState({ won: true }));
    await page.waitForTimeout(200);
    await page.evaluate(() =>
      window.playerStore.setState({
        won: false,
        reset: window.playerStore.getState().reset + 1,
      }),
    );
    await page.waitForTimeout(WIN_RESULT_CARD_DELAY_MS + 200);
    expect(await page.locator(".win").count()).toBe(0);

    const lossCard = await resultCardAfter(page, { lost: true });
    expect(lossCard).toBeLessThan(WIN_RESULT_CARD_DELAY_MS / 2);
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.textContent))
      .toBe("Play again");
    await page.context().close();
  });

  it("shows a win's card at once on the software renderer, which draws no burst", async () => {
    const page = await openPlayer("software");
    const winCard = await resultCardAfter(page, { won: true });
    expect(winCard).toBeLessThan(WIN_RESULT_CARD_DELAY_MS / 2);
    expect(await page.locator(".win h1").textContent()).toBe(
      "Adventure complete",
    );
    await page.context().close();
  });
});
