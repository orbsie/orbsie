import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  PARCEL_ARRIVAL_FROM,
  PARCEL_ARRIVAL_SECONDS,
  ParcelTransitionController,
} from "../src/lib/parcel-transition";

type Mode = "landing" | "workspace";

function fakeComposer() {
  let mode: Mode = "landing";
  let workspace = { left: 20, top: 88, width: 342, height: 600 };
  const values = new Map<string, string>();
  const attributes = new Set<string>();
  const style = {
    getPropertyValue: (name: string) => values.get(name) ?? "",
    removeProperty: (name: string) => {
      values.delete(name);
    },
    setProperty: (name: string, value: string) => {
      values.set(name, value);
    },
    get transform() {
      return values.get("transform") ?? "";
    },
    set transform(value: string) {
      values.set("transform", value);
    },
    get width() {
      return values.get("width") ?? "";
    },
    set width(value: string) {
      values.set("width", value);
    },
    get translate() {
      return values.get("translate") ?? "";
    },
    set translate(value: string) {
      values.set("translate", value);
    },
  };
  const base = () =>
    (() => {
      const widthValue = Number.parseFloat(values.get("width") ?? "");
      const width = Number.isFinite(widthValue)
        ? widthValue
        : mode === "landing"
          ? 500
          : workspace.width;
      const heightValue = Number.parseFloat(values.get("height") ?? "");
      const height = Number.isFinite(heightValue)
        ? heightValue
        : mode === "landing"
          ? 200
          : workspace.height;
      return mode === "landing"
        ? { left: 500 - width / 2, top: 300, width, height }
        : { ...workspace, width, height };
    })();
  const element = {
    style,
    setAttribute: (name: string) => attributes.add(name),
    removeAttribute: (name: string) => attributes.delete(name),
    hasAttribute: (name: string) => attributes.has(name),
    getBoundingClientRect: () => {
      const box = base();
      const translate = values.get("translate") ?? "";
      const match = translate.match(/([-\d.]+)px\s+([-\d.]+)px/);
      return {
        left: box.left + (match ? Number(match[1]) : 0),
        top: box.top + (match ? Number(match[2]) : 0),
        width: box.width,
        height: box.height,
        right: box.left + box.width,
        bottom: box.top + box.height,
        x: box.left,
        y: box.top,
        toJSON: () => ({}),
      };
    },
    setMode(next: Mode) {
      mode = next;
    },
    setWorkspace(next: typeof workspace) {
      workspace = next;
    },
  } as unknown as HTMLElement & {
    setMode: (next: Mode) => void;
    setWorkspace: (next: typeof workspace) => void;
  };
  return element;
}

describe("parcel transition controller", () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        innerWidth: 1000,
        innerHeight: 800,
        matchMedia: () => ({ matches: false }),
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: originalWindow,
    });
  });

  it("opens a direct workspace at its settled destination", () => {
    const controller = new ParcelTransitionController();
    const composer = fakeComposer();
    composer.setMode("workspace");
    controller.reset(1);
    controller.attachUi(composer);
    controller.setUiLayout(false);
    expect(composer.style.getPropertyValue("translate")).toBe("");
    expect(composer.style.getPropertyValue("width")).toBe("");
    expect(controller.uiDestination).toBeUndefined();
  });

  it("reports where the moving composer will rest", () => {
    const controller = new ParcelTransitionController();
    const composer = fakeComposer();
    controller.attachRenderer();
    controller.reset(0);
    controller.attachUi(composer);
    controller.setUiLayout(true);
    expect(controller.uiDestination).toBeUndefined();
    composer.setMode("workspace");
    controller.setTarget(1);
    controller.setUiLayout(false);
    controller.step(0.1);
    // Mid-move the box is interpolated; the destination is the workspace.
    expect(composer.getBoundingClientRect().left).toBeGreaterThan(20);
    expect(controller.uiDestination).toEqual({
      x: 20,
      y: 88,
      width: 342,
      height: 600,
    });
    for (let frame = 0; frame < 10; frame++) controller.step(0.1);
    expect(controller.uiDestination).toBeUndefined();
  });

  it("finishes the composer and descent at the same wall-clock times on a slow renderer", () => {
    const controller = new ParcelTransitionController();
    const composer = fakeComposer();
    controller.attachRenderer();
    controller.attachUi(composer);
    controller.setUiLayout(true);
    composer.setMode("workspace");
    controller.setTarget(1);
    controller.setUiLayout(false);
    for (let frame = 0; frame < 3; frame++) controller.step(0.4);
    expect(composer.style.getPropertyValue("translate")).toBe("");
    expect(composer.style.getPropertyValue("width")).toBe("");
    for (let frame = 3; frame < 10; frame++) controller.step(0.4);
    expect(controller.snapshot).toMatchObject({ progress: 1, settled: true });
  });

  it("measures a clean destination and preserves the current visual box on reverse", () => {
    const controller = new ParcelTransitionController();
    const composer = fakeComposer();
    controller.attachRenderer();
    controller.reset(0);
    controller.attachUi(composer);
    controller.setUiLayout(true);
    composer.setMode("workspace");
    controller.setTarget(1);
    controller.setUiLayout(false);
    controller.step(0.1);
    const beforeResize = composer.getBoundingClientRect();
    expect(beforeResize.left).toBeGreaterThan(20);
    expect(beforeResize.left).toBeLessThan(250);
    expect(beforeResize.width).toBeGreaterThan(342);
    expect(beforeResize.width).toBeLessThan(500);
    expect(beforeResize.height).toBeGreaterThan(200);
    expect(beforeResize.height).toBeLessThan(600);

    composer.setWorkspace({ left: 40, top: 100, width: 400, height: 600 });
    controller.refreshUi();
    const afterResize = composer.getBoundingClientRect();
    expect(afterResize.left).toBeCloseTo(beforeResize.left, 6);
    expect(afterResize.width).toBeCloseTo(beforeResize.width, 6);
    controller.step(0.1);
    const afterResizeStep = composer.getBoundingClientRect();
    expect(afterResizeStep.left).toBeLessThan(afterResize.left);
    expect(afterResizeStep.left).toBeGreaterThan(40);
    expect(afterResizeStep.width).toBeLessThan(afterResize.width);
    expect(afterResizeStep.width).toBeGreaterThan(400);

    const beforeReverse = composer.getBoundingClientRect();
    composer.setMode("landing");
    controller.setTarget(0);
    controller.setUiLayout(true);
    const reverseStart = composer.getBoundingClientRect();
    expect(reverseStart.left).toBeCloseTo(beforeReverse.left, 6);
    expect(reverseStart.width).toBeCloseTo(beforeReverse.width, 6);
    expect(reverseStart.height).toBeCloseTo(beforeReverse.height, 6);
    controller.step(0.1);
    const reverseMid = composer.getBoundingClientRect();
    expect(reverseMid.left).toBeGreaterThan(reverseStart.left);
    expect(reverseMid.left).toBeLessThan(250);
    expect(reverseMid.width).toBeGreaterThan(reverseStart.width);
    expect(reverseMid.width).toBeLessThan(500);
    for (let i = 0; i < 10; i++) controller.step(0.1);
    const reverseEnd = composer.getBoundingClientRect();
    expect(reverseEnd.left).toBeCloseTo(250, 6);
    expect(reverseEnd.width).toBeCloseTo(500, 6);
    expect(composer.style.getPropertyValue("translate")).toBe("");
    expect(composer.style.getPropertyValue("width")).toBe("");
    expect(composer.style.getPropertyValue("height")).toBe("");
    expect(composer.hasAttribute("data-parcel-moving")).toBe(false);
  });

  it("preserves the composer leg across a camera reset for a new project", () => {
    const controller = new ParcelTransitionController();
    const composer = fakeComposer();
    controller.attachRenderer();
    controller.attachUi(composer);
    controller.setUiLayout(true);

    composer.setMode("workspace");
    controller.setUiLayout(false);
    controller.setTarget(1);
    controller.step(0.2);
    const beforeReset = composer.getBoundingClientRect();
    expect(beforeReset.left).toBeGreaterThan(20);
    expect(beforeReset.left).toBeLessThan(250);

    controller.reset(0);
    expect(controller.snapshot.progress).toBe(0);
    expect(composer.getBoundingClientRect()).toMatchObject({
      left: beforeReset.left,
      top: beforeReset.top,
      width: beforeReset.width,
      height: beforeReset.height,
    });
    controller.step(0.2);
    expect(composer.getBoundingClientRect().left).toBeLessThan(
      beforeReset.left,
    );
  });

  it("returns control to keyboard viewport styles as soon as the keyboard opens", () => {
    const controller = new ParcelTransitionController();
    const composer = fakeComposer();
    controller.attachRenderer();
    controller.attachUi(composer);
    controller.setUiLayout(true);
    composer.setMode("workspace");
    controller.setUiLayout(false);
    expect(composer.hasAttribute("data-parcel-moving")).toBe(true);

    composer.setAttribute("data-keyboard-open", "");
    controller.refreshUi();
    expect(composer.hasAttribute("data-parcel-moving")).toBe(false);
    expect(composer.style.getPropertyValue("translate")).toBe("");
    expect(composer.style.getPropertyValue("height")).toBe("");
  });

  it("refreshes a settled responsive destination", () => {
    const controller = new ParcelTransitionController();
    const composer = fakeComposer();
    composer.setMode("workspace");
    controller.reset(1);
    controller.attachUi(composer);
    composer.setWorkspace({ left: 40, top: 100, width: 400, height: 600 });
    controller.refreshUi();
    const destination = composer.getBoundingClientRect();
    expect(destination.left).toBe(40);
    expect(destination.width).toBe(400);
    expect(composer.style.getPropertyValue("translate")).toBe("");
  });

  it("reaches the final workspace on the first frame after a long stall", () => {
    const controller = new ParcelTransitionController();
    const composer = fakeComposer();
    controller.attachRenderer();
    controller.reset(0);
    controller.attachUi(composer);
    controller.setUiLayout(true);
    composer.setMode("workspace");
    controller.setTarget(1);
    controller.setUiLayout(false);
    controller.step(10);
    const frame = composer.getBoundingClientRect();
    expect(frame.width).toBe(342);
    expect(composer.style.getPropertyValue("translate")).toBe("");
    expect(controller.snapshot).toMatchObject({ progress: 1, settled: true });
  });

  it("detaches a software fallback renderer without leaving a stale attachment", () => {
    const controller = new ParcelTransitionController();
    const detach = controller.attachRenderer();
    expect(controller.hasRenderer).toBe(true);
    detach();
    expect(controller.hasRenderer).toBe(false);
    detach();
    expect(controller.hasRenderer).toBe(false);
  });

  it("lands an Orb opened from the planet in step with the composer", () => {
    const controller = new ParcelTransitionController();
    const composer = fakeComposer();
    controller.attachRenderer();
    controller.reset(0);
    controller.attachUi(composer);
    controller.setUiLayout(true);
    composer.setMode("workspace");
    controller.arrive();
    controller.setUiLayout(false);
    expect(controller.snapshot).toMatchObject({
      progress: PARCEL_ARRIVAL_FROM,
      target: 1,
      settled: false,
    });
    const seen = new Set<number>();
    for (let frame = 0; frame < 3; frame++) {
      controller.step(PARCEL_ARRIVAL_SECONDS / 3 - 0.01);
      seen.add(controller.snapshot.progress);
    }
    expect(seen.size).toBe(3);
    controller.step(0.05);
    expect(controller.snapshot).toMatchObject({ progress: 1, settled: true });
    expect(composer.style.getPropertyValue("translate")).toBe("");
  });

  it("lands from the current height when an ascent is reopened above the arrival start", () => {
    const controller = new ParcelTransitionController();
    controller.reset(1);
    controller.setTarget(0);
    // Back to planet, then reopen the same Orb while the ascent is still high.
    let previous = 1;
    while (controller.snapshot.progress > 0.86) {
      previous = controller.snapshot.progress;
      controller.step(1 / 60);
    }
    const reopenedAt = controller.snapshot.progress;
    expect(reopenedAt).toBeGreaterThan(PARCEL_ARRIVAL_FROM);
    expect(reopenedAt).toBeLessThan(previous);
    controller.arrive();
    expect(controller.snapshot).toMatchObject({
      progress: reopenedAt,
      target: 1,
      settled: false,
    });
    // It never jumps back: each frame moves forward from where it was.
    let last = reopenedAt;
    let elapsed = 0;
    while (controller.snapshot.progress < 1 && elapsed < 2) {
      controller.step(1 / 60);
      elapsed += 1 / 60;
      expect(controller.snapshot.progress).toBeGreaterThanOrEqual(last);
      expect(controller.snapshot.progress - last).toBeLessThan(0.02);
      last = controller.snapshot.progress;
    }
    expect(controller.snapshot).toMatchObject({ progress: 1, settled: true });
    // The shorter remaining stretch takes proportionally less time.
    expect(elapsed).toBeLessThan(PARCEL_ARRIVAL_SECONDS * 0.5);
    // From the planet at rest it still starts at the arrival's start.
    controller.reset(0);
    controller.arrive();
    expect(controller.snapshot.progress).toBe(PARCEL_ARRIVAL_FROM);
    expect(controller.snapshot.duration).toBe(PARCEL_ARRIVAL_SECONDS);
  });

  it("plays the arrival only for an open the landing UI requested", () => {
    const controller = new ParcelTransitionController();
    // A reload, history step or play link never asks.
    expect(controller.takeArrivalRequest()).toBe(false);
    controller.requestArrival();
    expect(controller.takeArrivalRequest()).toBe(true);
    // The request is used once, by the next project or phase change.
    expect(controller.takeArrivalRequest()).toBe(false);
  });

  it("cuts straight to the workspace when reduced motion is requested", () => {
    const controller = new ParcelTransitionController();
    controller.arrive(true);
    expect(controller.snapshot).toMatchObject({ progress: 1, settled: true });
    controller.step(1 / 60, true);
    expect(controller.snapshot).toMatchObject({ progress: 1, settled: true });
  });

  it("holds the descent at a pinned progress only while a test probe asks", () => {
    const probe = globalThis as { __orbsieDescentProbe?: { hold?: number } };
    const controller = new ParcelTransitionController();
    controller.reset(0);
    controller.setTarget(1);
    try {
      probe.__orbsieDescentProbe = { hold: 0.42 };
      for (let frame = 0; frame < 5; frame++) controller.step(1);
      expect(controller.snapshot).toMatchObject({
        progress: 0.42,
        settled: false,
      });
      probe.__orbsieDescentProbe = {};
      controller.step(1 / 60);
      expect(controller.snapshot.progress).toBeGreaterThan(0.42);
      controller.step(10);
      expect(controller.snapshot).toMatchObject({ progress: 1, settled: true });
    } finally {
      delete probe.__orbsieDescentProbe;
    }
  });
});
