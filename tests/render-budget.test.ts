import { describe, expect, it } from "vitest";
import {
  COARSE_POINTER_FRAME_INTERVAL_MS,
  entityMovesContinuously,
  FrameKeepAwake,
  frameStride,
  IDLE_FRAME_INTERVAL_MS,
  maximumLandingRenderDpr,
  maximumRenderDpr,
  RenderBudget,
} from "../src/lib/render-budget";

function frames(budget: RenderBudget, fps: number, seconds: number) {
  const changes: number[] = [];
  for (let i = 0; i < fps * seconds; i++) {
    const change = budget.sample(1 / fps);
    if (change !== undefined) changes.push(change);
  }
  return changes;
}

/** Frame rate follows the current level, as on a GPU-bound device. */
function levelBound(
  budget: RenderBudget,
  fpsAt: (dpr: number) => number,
  seconds: number,
) {
  const changes: { at: number; dpr: number }[] = [];
  let at = 0;
  while (at < seconds) {
    const delta = 1 / fpsAt(budget.dpr);
    at += delta;
    const change = budget.sample(delta);
    if (change !== undefined) changes.push({ at, dpr: change });
  }
  return changes;
}

describe("adaptive rendering budget", () => {
  it("keeps normal density on small screens and caps large backing buffers", () => {
    expect(maximumRenderDpr(390, 844, 3)).toBe(1.5);
    expect(maximumRenderDpr(1440, 1000, 1)).toBe(1);
    for (const [width, height] of [
      [1920, 1080],
      [3840, 2160],
    ]) {
      const large = maximumRenderDpr(width, height, 2);
      expect(width * height * large * large).toBeCloseTo(2_500_000);
    }
  });
  it("grows landing resolution from the editor cap only with measured headroom", () => {
    const editorCap = maximumRenderDpr(390, 844, 3);
    const landingCap = maximumLandingRenderDpr(390, 844, 3);
    expect(landingCap).toBe(2);
    const landing = new RenderBudget(landingCap, editorCap);
    expect(landing.dpr).toBe(1.5);
    expect(frames(landing, 60, 8)).toEqual([]);
    expect(frames(landing, 60, 8)).toEqual([1.625]);
    expect(
      maximumLandingRenderDpr(2560, 1440, 3) ** 2 * 2560 * 1440,
    ).toBeCloseTo(2_500_000);
  });
  it("ignores startup and isolated slow frames, then reduces sustained load", () => {
    const budget = new RenderBudget(1.5);
    expect(frames(budget, 20, 2)).toEqual([]);
    budget.sample(0.1);
    expect(frames(budget, 60, 4)).toEqual([]);
    expect(frames(budget, 20, 6)).toContain(1.25);
  });
  it("bounds degraded resolution and recovers one step at a time after the backoff", () => {
    const budget = new RenderBudget(1.5);
    expect(frames(budget, 20, 30)).toEqual([1.25, 1, 0.75]);
    expect(budget.dpr).toBe(0.75);
    // Half-rate frames are a severe failure: those levels wait 2 minutes.
    expect(frames(budget, 60, 90)).toEqual([]);
    expect(frames(budget, 60, 20)).toEqual([0.875]);
    expect(frames(budget, 60, 60)).toEqual([1, 1.125, 1.25, 1.375, 1.5]);
    expect(budget.dpr).toBe(1.5);
  });
  it("settles a GPU-bound device instead of oscillating", () => {
    // 30 fps whenever the level is above 1.25, 60 fps at or below it.
    const budget = new RenderBudget(1.5);
    const changes = levelBound(budget, (dpr) => (dpr > 1.25 ? 30 : 60), 120);
    expect(changes.length).toBeLessThanOrEqual(2);
    expect(budget.dpr).toBe(1.25);
    // One later probe fails, and the level is then pinned for the session.
    const later = levelBound(budget, (dpr) => (dpr > 1.25 ? 30 : 60), 600);
    expect(later.map(({ dpr }) => dpr)).toEqual([1.375, 1.25]);
    expect(budget.dpr).toBe(1.25);
  });
  it("retries a marginal failure after 30 seconds, then 2 minutes, then never", () => {
    const budget = new RenderBudget(1.5);
    const changes = levelBound(budget, (dpr) => (dpr > 1.25 ? 34 : 60), 600);
    expect(changes.map(({ dpr }) => dpr)).toEqual([
      1.375, 1.25, 1.375, 1.25, 1.375, 1.25,
    ]);
    const [, settled, firstRetry, , secondRetry] = changes.map(({ at }) => at);
    expect(firstRetry - settled).toBeGreaterThanOrEqual(30);
    expect(firstRetry - settled).toBeLessThan(34);
    expect(secondRetry - firstRetry).toBeGreaterThanOrEqual(120);
    expect(budget.dpr).toBe(1.25);
  });
  it("does not mistake main-thread long tasks for GPU load", () => {
    // A streamed build: most frames on time, a third blocked by long tasks.
    const budget = new RenderBudget(1.5);
    const changes: number[] = [];
    for (let second = 0; second < 60; second++)
      for (let frame = 0; frame < 15; frame++) {
        const delta = frame % 3 === 2 ? 0.1 : 1 / 60;
        const change = budget.sample(delta);
        if (change !== undefined) changes.push(change);
      }
    expect(changes).toEqual([]);
  });
  it("keeps a reduced level and its failure memory across canvas resizes", () => {
    const budget = new RenderBudget(1.5);
    levelBound(budget, (dpr) => (dpr > 1.25 ? 30 : 60), 20);
    expect(budget.dpr).toBe(1.25);
    // Rotation or a sheet resize leaves the cap unchanged.
    expect(budget.resize(1.5)).toBeUndefined();
    expect(budget.dpr).toBe(1.25);
    // A larger canvas lowers the cap; the reduced share of it is kept.
    expect(budget.resize(1.2)).toBeCloseTo(1);
    expect(budget.maximum).toBe(1.2);
    // The remembered ceiling scales too: no raise before its backoff.
    expect(frames(budget, 60, 60)).toEqual([]);
    expect(budget.resize(1.5)).toBeCloseTo(1.25);
  });
  it("does not increase a large-screen cap when lowering quality", () => {
    const budget = new RenderBudget(0.55);
    frames(budget, 20, 30);
    expect(budget.dpr).toBe(0.55);
  });
  it("responds even when a visible device can only render four frames per second", () => {
    const budget = new RenderBudget(1);
    frames(budget, 4, 8);
    expect(budget.dpr).toBe(0.75);
  });
  it("discards hidden-tab pauses instead of interpreting them as GPU load", () => {
    const budget = new RenderBudget(1);
    frames(budget, 60, 3);
    for (let i = 0; i < 100; i++) budget.sample(1, false);
    expect(frames(budget, 60, 10)).toEqual([]);
    expect(budget.dpr).toBe(1);
  });

  it("paces idle and coarse-pointer frames evenly on common displays", () => {
    const hz = (rate: number) => 1000 / rate;
    // Idle editor: about 20 fps whatever the display.
    expect(frameStride(hz(60), IDLE_FRAME_INTERVAL_MS)).toBe(3);
    expect(frameStride(hz(120), IDLE_FRAME_INTERVAL_MS)).toBe(6);
    // Coarse pointer: 60 fps on 120 Hz, untouched at 60 and 90 Hz.
    expect(frameStride(hz(120), COARSE_POINTER_FRAME_INTERVAL_MS)).toBe(2);
    expect(frameStride(hz(60), COARSE_POINTER_FRAME_INTERVAL_MS)).toBe(1);
    expect(frameStride(hz(90), COARSE_POINTER_FRAME_INTERVAL_MS)).toBe(1);
    // Continuous rendering and nonsense inputs render every display frame.
    expect(frameStride(hz(60), 0)).toBe(1);
    expect(frameStride(Number.NaN, IDLE_FRAME_INTERVAL_MS)).toBe(1);
  });

  it("never idles an editor scene with a ready mover", () => {
    const mover = { stage: "ready", behavior: { type: "move" } };
    expect(entityMovesContinuously(mover)).toBe(true);
    expect(
      entityMovesContinuously({
        stage: "ready",
        behavior: { type: "move", speed: 2, amplitude: 1, axis: "x" },
      }),
    ).toBe(true);
    // Not moving: still forming, static, or a mover with no speed or range.
    expect(entityMovesContinuously({ ...mover, stage: "seed" })).toBe(false);
    expect(
      entityMovesContinuously({ stage: "ready", behavior: { type: "static" } }),
    ).toBe(false);
    expect(entityMovesContinuously({ stage: "ready" })).toBe(false);
    expect(
      entityMovesContinuously({
        stage: "ready",
        behavior: { type: "move", speed: 0 },
      }),
    ).toBe(false);
    expect(
      entityMovesContinuously({
        stage: "ready",
        behavior: { type: "move", amplitude: 0 },
      }),
    ).toBe(false);
  });

  it("keeps the cadence awake while any hold is outstanding", () => {
    const keepAwake = new FrameKeepAwake();
    let wakes = 0;
    const unsubscribe = keepAwake.subscribe(() => {
      wakes += 1;
    });
    expect(keepAwake.held).toBe(false);
    const pulse = keepAwake.hold();
    const sway = keepAwake.hold();
    expect(wakes).toBe(2);
    pulse();
    pulse();
    expect(keepAwake.held).toBe(true);
    sway();
    expect(keepAwake.held).toBe(false);
    unsubscribe();
    keepAwake.hold();
    expect(wakes).toBe(2);
    expect(keepAwake.held).toBe(true);
  });
});
