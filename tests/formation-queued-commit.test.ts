import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

type RaceResult = {
  log: string[];
  committedAfterDispose: string[];
  disposals: Record<string, number>;
  shownBeforeUnmount: string;
  pending: number;
};

declare global {
  interface Window {
    formationRace: (commit: boolean) => Promise<RaceResult>;
  }
}

const root = fileURLToPath(new URL("..", import.meta.url));
const origin = "https://orbsie-formation-race.test";

/**
 * A formation-like component on a real react-three-fiber root. Its resource
 * bookkeeping mirrors Formation in src/components/world.tsx: the first shape
 * is prepared in the layout effect, a replacement in the formation queue; the
 * effect's cleanup disposes a prepared shape React has not committed; a
 * replaced committed shape is disposed after its successor commits.
 */
const fixture = `
import * as THREE from "three";
import { createRoot, extend } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import {
  FormationPreparationQueue,
  formationPreparationHost,
} from "./src/lib/formation-preparation";

extend({ Group: THREE.Group });

const EMPTY = { id: "empty", disposed: false };
const nextTask = () =>
  new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve(undefined);
    channel.port2.postMessage(undefined);
  });
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

window.formationRace = async (commit) => {
  const log = [];
  const committedAfterDispose = [];
  const disposals = {};
  const dispose = (resource) => {
    if (resource === EMPTY || resource.disposed) return;
    resource.disposed = true;
    disposals[resource.id] = (disposals[resource.id] ?? 0) + 1;
    log.push("dispose " + resource.id);
  };
  const store = create(() => ({ recipe: 0 }));
  let drain;
  const host = commit
    ? { ...formationPreparationHost, requestDrain: (next) => (drain = next) }
    : {
        now: formationPreparationHost.now,
        hold: formationPreparationHost.hold,
        requestDrain: (next) => (drain = next),
      };
  const queue = new FormationPreparationQueue(host);
  let shown = EMPTY.id;

  function Shape() {
    const recipe = store((state) => state.recipe);
    const [resource, setResource] = useState(EMPTY);
    const active = useRef(resource);
    const mounted = useRef(false);
    const allocations = useRef(new Set());
    useLayoutEffect(() => {
      for (const allocation of allocations.current) {
        if (allocation.committed) continue;
        allocation.cancelled = true;
        allocations.current.delete(allocation);
        dispose(allocation.resource);
      }
      let prepared;
      const prepare = () => {
        const next = { id: "r" + recipe, disposed: false };
        const allocation = { resource: next, cancelled: false, committed: false };
        prepared = allocation;
        allocations.current.add(allocation);
        log.push("prepare " + next.id);
        setResource((current) => (allocation.cancelled ? current : next));
      };
      let cancel;
      if (active.current === EMPTY) prepare();
      else cancel = queue.enqueue(() => prepare());
      return () => {
        cancel?.();
        if (!prepared) return;
        prepared.cancelled = true;
        allocations.current.delete(prepared);
        if (!prepared.committed) dispose(prepared.resource);
      };
    }, [recipe]);
    useLayoutEffect(() => {
      active.current = resource;
      shown = resource.id;
      if (resource === EMPTY) return;
      log.push("commit " + resource.id);
      if (resource.disposed) committedAfterDispose.push(resource.id);
      for (const allocation of allocations.current)
        if (allocation.resource === resource) {
          allocation.committed = true;
          break;
        }
    }, [resource]);
    useEffect(() => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        queueMicrotask(() => {
          if (!mounted.current || active.current !== resource) dispose(resource);
        });
      };
    }, [resource]);
    return <group name={resource.id} />;
  }

  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const reactRoot = createRoot(canvas);
  await reactRoot.configure({ frameloop: "never" });
  reactRoot.render(<Shape />);
  await settle();
  // A refined record replaces the shape on screen: its preparation queues.
  store.setState({ recipe: 1 });
  await settle();
  // In one frame, the queue's drain finishes r1, then the stream's next task
  // applies the record after it, before React's own task can render r1.
  const drained = drain;
  drain = undefined;
  const drainTask = new MessageChannel();
  drainTask.port1.onmessage = () => {
    log.push("drain");
    drained();
  };
  const streamTask = new MessageChannel();
  streamTask.port1.onmessage = () => {
    log.push("next record");
    store.setState({ recipe: 2 });
  };
  drainTask.port2.postMessage(undefined);
  streamTask.port2.postMessage(undefined);
  await nextTask();
  await settle();
  // The superseding shape finishes in a later frame.
  while (drain) {
    const next = drain;
    drain = undefined;
    next();
    await settle();
  }
  const shownBeforeUnmount = shown;
  reactRoot.unmount();
  await settle();
  canvas.remove();
  return {
    log,
    committedAfterDispose,
    disposals,
    shownBeforeUnmount,
    pending: queue.pending,
  };
};
`;

async function bundleFixture() {
  const result = await build({
    stdin: { contents: fixture, loader: "tsx", resolveDir: root },
    bundle: true,
    write: false,
    format: "esm",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  return result.outputFiles[0].text;
}

describe("queued formation shapes in a browser", () => {
  let browser: Browser;
  let page: Page;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    const js = await bundleFixture();
    browser = await chromium.launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
    });
    const context = await browser.newContext({ serviceWorkers: "block" });
    const files: Record<string, { contentType: string; body: string }> = {
      "/": {
        contentType: "text/html",
        body: `<!doctype html><script type="module" src="/fixture.js"></script>`,
      },
      "/fixture.js": { contentType: "text/javascript", body: js },
    };
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const file = files[url.pathname];
      return file ? route.fulfill(file) : route.fulfill({ status: 404 });
    });
    page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(origin);
    await page.waitForFunction(() => typeof window.formationRace === "function");
  }, 120000);

  afterAll(async () => {
    await browser?.close();
  });

  it("would commit a disposed shape if the drain left the commit to React", async () => {
    // Documents the race the page queue's synchronous commit closes: the
    // stream's record re-runs the effect between the drain and React's
    // render, the cleanup disposes r1, and React commits r1 anyway.
    const result = await page.evaluate(() => window.formationRace(false));
    expect(result.log.indexOf("dispose r1")).toBeGreaterThan(
      result.log.indexOf("next record"),
    );
    expect(result.committedAfterDispose).toEqual(["r1"]);
  }, 30000);

  it("commits a finished queued shape before any later task can supersede it", async () => {
    const result = await page.evaluate(() => window.formationRace(true));
    expect(result.committedAfterDispose).toEqual([]);
    const drained = result.log.indexOf("drain");
    // r1 shows inside the drain task, before the next record applies, and
    // the shape it replaced is released in that task too.
    expect(result.log.slice(drained, result.log.indexOf("next record"))).toEqual(
      ["drain", "prepare r1", "commit r1", "dispose r0"],
    );
    expect(result.shownBeforeUnmount).toBe("r2");
    expect(result.pending).toBe(0);
    // Every shape is disposed exactly once, each after it stopped showing.
    expect(result.disposals).toEqual({ r0: 1, r1: 1, r2: 1 });
    expect(result.log.indexOf("dispose r1")).toBeGreaterThan(
      result.log.indexOf("commit r2"),
    );
    expect(pageErrors).toEqual([]);
  }, 30000);
});
