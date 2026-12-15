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

type RecolorScenario = "replace" | "unmount" | "supersede";

type RecolorResult = {
  log: string[];
  /** Resources React committed after they were released. */
  committedAfterRelease: string[];
  /** How many times each buffer was freed. */
  freed: Record<string, number>;
  /** Buffers freed while a mounted formation still drew them. */
  freedWhileDrawn: string[];
  shownBeforeUnmount: string;
  pending: number;
};

declare global {
  interface Window {
    formationRace: (commit: boolean) => Promise<RaceResult>;
    formationRecolor: (
      scenario: RecolorScenario,
      legacy?: boolean,
    ) => Promise<RecolorResult>;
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
import {
  holdFormationBuffers,
  releaseFormationBuffers,
} from "./src/lib/formation-shared-buffers";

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

/**
 * A recolor in place, as Formation does it: a new colour for the shape on
 * screen is written into that shape's buffers, and a successor resource
 * that draws the same buffers takes over. Both hold the buffers
 * (formation-shared-buffers); the successor is registered and cleaned up
 * like a prepared shape. With "legacy", the first version instead: the
 * predecessor is marked released and the successor is not registered.
 */
window.formationRecolor = async (scenario, legacy = false) => {
  const log = [];
  const committedAfterRelease = [];
  const freed = {};
  const freedWhileDrawn = [];
  let drawn;
  let nextBuffers = 0;
  const release = (resource) => {
    if (resource === EMPTY || resource.disposed) return;
    resource.disposed = true;
    log.push("release " + resource.id);
    if (!releaseFormationBuffers(resource.buffers)) return;
    const id = resource.buffers.id;
    freed[id] = (freed[id] ?? 0) + 1;
    log.push("free " + id);
    if (drawn === resource.buffers) freedWhileDrawn.push(id);
  };
  const store = create(() => ({ shape: 0, color: 0, visible: true }));
  let drain;
  const queue = new FormationPreparationQueue({
    ...formationPreparationHost,
    requestDrain: (next) => (drain = next),
  });
  let shown = EMPTY.id;
  let afterRecolor;

  function Shape() {
    const shape = store((state) => state.shape);
    const color = store((state) => state.color);
    const [resource, setResource] = useState(EMPTY);
    const active = useRef(resource);
    const mounted = useRef(false);
    const allocations = useRef(new Set());
    useLayoutEffect(() => {
      for (const allocation of allocations.current) {
        if (allocation.committed) continue;
        allocation.cancelled = true;
        allocations.current.delete(allocation);
        release(allocation.resource);
      }
      let prepared;
      const id = "s" + shape + "c" + color;
      const register = (next) => {
        const allocation = { resource: next, cancelled: false, committed: false };
        prepared = allocation;
        allocations.current.add(allocation);
        setResource((current) => (allocation.cancelled ? current : next));
      };
      const prepare = () => {
        const buffers = holdFormationBuffers();
        buffers.id = "b" + nextBuffers++;
        log.push("prepare " + id + " on " + buffers.id);
        register({ id, shape, buffers, disposed: false });
      };
      const recolorInPlace = () => {
        const displayed = active.current;
        if (
          displayed === EMPTY ||
          displayed.disposed ||
          displayed.shape !== shape
        )
          return false;
        log.push("recolor " + displayed.id + " as " + id);
        if (legacy) {
          displayed.disposed = true;
          const next = { id, shape, buffers: displayed.buffers, disposed: false };
          setResource(next);
        } else
          register({
            id,
            shape,
            buffers: holdFormationBuffers(displayed.buffers),
            disposed: false,
          });
        const after = afterRecolor;
        afterRecolor = undefined;
        after?.();
        return true;
      };
      let cancel;
      if (active.current === EMPTY) prepare();
      else if (!recolorInPlace()) cancel = queue.enqueue(() => prepare());
      return () => {
        cancel?.();
        if (!prepared) return;
        prepared.cancelled = true;
        allocations.current.delete(prepared);
        if (!prepared.committed) release(prepared.resource);
      };
    }, [shape, color]);
    useLayoutEffect(() => {
      active.current = resource;
      shown = resource.id;
      drawn = resource === EMPTY ? undefined : resource.buffers;
      if (resource === EMPTY) return;
      log.push("commit " + resource.id);
      if (resource.disposed) committedAfterRelease.push(resource.id);
      for (const allocation of allocations.current)
        if (allocation.resource === resource) {
          allocation.committed = true;
          break;
        }
    }, [resource]);
    useLayoutEffect(
      () => () => {
        drawn = undefined;
      },
      [],
    );
    useEffect(() => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        queueMicrotask(() => {
          if (!mounted.current || active.current !== resource) release(resource);
        });
      };
    }, [resource]);
    return <group name={resource.id} />;
  }

  function World() {
    const visible = store((state) => state.visible);
    return visible ? <Shape /> : null;
  }

  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const reactRoot = createRoot(canvas);
  await reactRoot.configure({ frameloop: "never" });
  reactRoot.render(<World />);
  await settle();
  if (scenario === "unmount")
    // The world drops the formation in the same flush that would commit
    // its recolored successor.
    afterRecolor = () => store.setState({ visible: false });
  if (scenario === "supersede")
    // Another colour arrives before the recolored successor commits.
    afterRecolor = () => store.setState({ color: 2 });
  store.setState({ color: 1 });
  await settle();
  if (scenario === "replace") {
    // A new shape replaces the recolored one through the queue.
    store.setState({ shape: 1 });
    await settle();
    while (drain) {
      const next = drain;
      drain = undefined;
      next();
      await settle();
    }
  }
  const shownBeforeUnmount = shown;
  reactRoot.unmount();
  await settle();
  canvas.remove();
  return {
    log,
    committedAfterRelease,
    freed,
    freedWhileDrawn,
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

  it("frees recolored buffers once, after the shape that replaces them commits", async () => {
    const result = await page.evaluate(() =>
      window.formationRecolor("replace"),
    );
    expect(result.log).toEqual([
      "prepare s0c0 on b0",
      "commit s0c0",
      "recolor s0c0 as s0c1",
      "commit s0c1",
      // The predecessor lets go; the recolored successor still draws b0.
      "release s0c0",
      "prepare s1c1 on b1",
      "commit s1c1",
      "release s0c1",
      "free b0",
      "release s1c1",
      "free b1",
    ]);
    expect(result.freed).toEqual({ b0: 1, b1: 1 });
    expect(result.freedWhileDrawn).toEqual([]);
    expect(result.committedAfterRelease).toEqual([]);
    expect(result.shownBeforeUnmount).toBe("s1c1");
    expect(result.pending).toBe(0);
    expect(pageErrors).toEqual([]);
  }, 30000);

  it("frees the buffers of a recolor whose formation unmounts before it commits", async () => {
    const result = await page.evaluate(() =>
      window.formationRecolor("unmount"),
    );
    expect(result.log).toEqual([
      "prepare s0c0 on b0",
      "commit s0c0",
      "recolor s0c0 as s0c1",
      // Never committed: the effect's cleanup releases it, and the shape on
      // screen frees the buffers when it unmounts.
      "release s0c1",
      "release s0c0",
      "free b0",
    ]);
    expect(result.freed).toEqual({ b0: 1 });
    expect(result.freedWhileDrawn).toEqual([]);
    expect(result.committedAfterRelease).toEqual([]);
    expect(result.shownBeforeUnmount).toBe("s0c0");
    expect(pageErrors).toEqual([]);
  }, 30000);

  it("would leak those buffers if the successor were not registered", async () => {
    // Documents what registering the successor closes: the first version
    // marked the predecessor released at hand-off and never registered the
    // successor, so neither could free the buffers.
    const result = await page.evaluate(() =>
      window.formationRecolor("unmount", true),
    );
    expect(result.log).toContain("recolor s0c0 as s0c1");
    expect(result.freed).toEqual({});
  }, 30000);

  it("keeps recolored buffers while a second recolor supersedes the first in one flush", async () => {
    const result = await page.evaluate(() =>
      window.formationRecolor("supersede"),
    );
    expect(result.freed).toEqual({ b0: 1 });
    expect(result.freedWhileDrawn).toEqual([]);
    expect(result.log.at(-1)).toBe("free b0");
    expect(result.shownBeforeUnmount).toBe("s0c2");
    // As with a shape prepared inside the effect, React commits the first
    // successor after the re-run's cleanup released it. Its buffers stay
    // held by the shape on screen and the second successor, so nothing it
    // draws is freed.
    expect(result.committedAfterRelease).toEqual(["s0c1"]);
    expect(pageErrors).toEqual([]);
  }, 30000);
});
