import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FORMATION_PREPARATION_BUDGET_MS,
  FormationPreparationQueue,
  type FormationPreparationStep,
} from "../src/lib/formation-preparation";
import {
  afterNextFrame,
  FRAME_WAIT_FALLBACK_MS,
  RECORD_APPLY_SLICE_MS,
  yieldToNextFrame,
} from "../src/lib/main-thread-yield";
import { FrameKeepAwake } from "../src/lib/render-budget";

/** A queue whose drains run when the test says a frame has been drawn. */
function harness(
  budgetMs = FORMATION_PREPARATION_BUDGET_MS,
  commit?: <T>(step: () => T) => T,
) {
  let clock = 0;
  const drains: (() => void)[] = [];
  const keepAwake = new FrameKeepAwake();
  const queue = new FormationPreparationQueue(
    {
      now: () => clock,
      requestDrain: (drain) => drains.push(drain),
      hold: () => keepAwake.hold(),
      commit,
    },
    budgetMs,
  );
  return {
    queue,
    keepAwake,
    drains,
    /** Advances the fake clock, as a step that takes this long would. */
    spend(ms: number) {
      clock += ms;
    },
    /** Runs the drain requested for the next frame, if any. */
    frame() {
      const drain = drains.shift();
      drain?.();
      return Boolean(drain);
    },
  };
}

describe("formation preparation queue", () => {
  it("finishes jobs in the order they were queued, as many per frame as the budget allows", () => {
    const { queue, spend, frame, drains } = harness();
    const ran: string[] = [];
    const job = (name: string, ms: number) => () => {
      ran.push(name);
      spend(ms);
    };
    queue.enqueue(job("a", 1));
    queue.enqueue(job("b", 1));
    queue.enqueue(job("c", 1));
    // One drain is requested however many jobs wait.
    expect(drains).toHaveLength(1);
    expect(ran).toEqual([]);
    // Cheap shapes (an undo, a recolor) finish together in one frame, so
    // their morphs start together.
    frame();
    expect(ran).toEqual(["a", "b", "c"]);
    expect(queue.pending).toBe(0);
    expect(drains).toHaveLength(0);
    // Expensive ones spread over frames, still in order.
    queue.enqueue(job("d", 4));
    queue.enqueue(job("e", 4));
    queue.enqueue(job("f", 4));
    frame();
    expect(ran.slice(3)).toEqual(["d", "e"]);
    expect(queue.pending).toBe(1);
    frame();
    expect(ran.slice(3)).toEqual(["d", "e", "f"]);
    expect(queue.pending).toBe(0);
  });

  it("commits each step's updates inside the drain, within the budget", () => {
    const events: string[] = [];
    let spendInCommit: (ms: number) => void = () => {};
    const { queue, spend, frame } = harness(
      FORMATION_PREPARATION_BUDGET_MS,
      (step) => {
        events.push("commit:start");
        const result = step();
        // React renders and commits what the step handed it: that time
        // counts against the budget like the step's own.
        events.push("commit:end");
        spendInCommit(2);
        return result;
      },
    );
    spendInCommit = spend;
    const job = (name: string) => () => {
      events.push(name);
      spend(1);
    };
    queue.enqueue(job("a"));
    queue.enqueue(job("b"));
    queue.enqueue(job("c"));
    frame();
    // a and b take 3 ms each with their commits; c waits for the next frame.
    expect(events).toEqual([
      "commit:start",
      "a",
      "commit:end",
      "commit:start",
      "b",
      "commit:end",
    ]);
    expect(queue.pending).toBe(1);
    frame();
    expect(events.slice(6)).toEqual(["commit:start", "c", "commit:end"]);
    // A multi-step job's next step comes back through the commit.
    const steps: string[] = [];
    queue.enqueue(() => {
      steps.push("build");
      return () => {
        steps.push("finish");
      };
    });
    frame();
    expect(steps).toEqual(["build", "finish"]);
    expect(queue.pending).toBe(0);
  });

  it("runs at least one step per frame however slow it is", () => {
    const { queue, spend, frame } = harness();
    const ran: string[] = [];
    let left = 3;
    const step: FormationPreparationStep = () => {
      ran.push(`step-${3 - left}`);
      spend(40);
      left -= 1;
      if (left > 0) return step;
    };
    queue.enqueue(step);
    frame();
    expect(ran).toEqual(["step-0"]);
    frame();
    expect(ran).toEqual(["step-0", "step-1"]);
    frame();
    expect(ran).toEqual(["step-0", "step-1", "step-2"]);
    expect(frame()).toBe(false);
  });

  it("runs a job's steps within the budget before starting the next job", () => {
    const { queue, spend, frame } = harness();
    const ran: string[] = [];
    const steps = (name: string, count: number, ms: number) => {
      let left = count;
      const step: FormationPreparationStep = () => {
        ran.push(`${name}${count - left}`);
        spend(ms);
        left -= 1;
        if (left > 0) return step;
      };
      return step;
    };
    queue.enqueue(steps("a", 3, 4));
    queue.enqueue(steps("b", 2, 2));
    queue.enqueue(steps("c", 3, 1));
    frame();
    // a0 (4 ms) then a1 (8 ms) spends the budget; a2 continues next frame.
    expect(ran).toEqual(["a0", "a1"]);
    frame();
    // a2 (4 ms) and b0 (2 ms) spend the next frame's budget.
    expect(ran).toEqual(["a0", "a1", "a2", "b0"]);
    frame();
    // b1 (2 ms), then all of c (3 ms) within the budget.
    expect(ran).toEqual(["a0", "a1", "a2", "b0", "b1", "c0", "c1", "c2"]);
    expect(queue.pending).toBe(0);
  });

  it("skips cancelled jobs and stops a job cancelled between its steps", () => {
    const { queue, spend, frame } = harness();
    const ran: string[] = [];
    const cancelFirst = queue.enqueue(() => {
      ran.push("first");
    });
    let cancelSecond = () => {};
    cancelSecond = queue.enqueue(() => {
      ran.push("second-0");
      spend(10);
      return () => {
        ran.push("second-1");
      };
    });
    queue.enqueue(() => {
      ran.push("third");
    });
    cancelFirst();
    cancelFirst();
    expect(queue.pending).toBe(2);
    frame();
    expect(ran).toEqual(["second-0"]);
    cancelSecond();
    frame();
    expect(ran).toEqual(["second-0", "third"]);
    expect(queue.pending).toBe(0);
  });

  it("ends a job that cancels itself while it runs", () => {
    const { queue, frame } = harness();
    let cancel = () => {};
    let continued = false;
    cancel = queue.enqueue(() => {
      cancel();
      return () => {
        continued = true;
      };
    });
    frame();
    expect(queue.pending).toBe(0);
    expect(frame()).toBe(false);
    expect(continued).toBe(false);
  });

  it("keeps every display frame while work waits, and releases once done", () => {
    const { queue, keepAwake, frame } = harness();
    expect(keepAwake.held).toBe(false);
    const cancel = queue.enqueue(() => undefined);
    queue.enqueue(() => undefined);
    expect(keepAwake.held).toBe(true);
    cancel();
    expect(keepAwake.held).toBe(true);
    frame();
    expect(queue.pending).toBe(0);
    expect(keepAwake.held).toBe(false);
    // A later job holds again.
    queue.enqueue(() => undefined);
    expect(keepAwake.held).toBe(true);
    frame();
    expect(keepAwake.held).toBe(false);
  });

  it("ends a job whose step throws, and keeps draining the others", () => {
    const { queue, keepAwake, frame } = harness();
    const ran: string[] = [];
    queue.enqueue(() => {
      throw new Error("broken shape");
    });
    queue.enqueue(() => {
      ran.push("next");
    });
    expect(() => frame()).toThrow("broken shape");
    expect(queue.pending).toBe(1);
    expect(keepAwake.held).toBe(true);
    frame();
    expect(ran).toEqual(["next"]);
    expect(queue.pending).toBe(0);
    expect(keepAwake.held).toBe(false);
  });

  it("runs a job queued by a running step in a later drain", () => {
    const { queue, frame, spend } = harness();
    const ran: string[] = [];
    queue.enqueue(() => {
      ran.push("outer");
      spend(7);
      queue.enqueue(() => {
        ran.push("inner");
      });
    });
    frame();
    expect(ran).toEqual(["outer"]);
    expect(queue.pending).toBe(1);
    frame();
    expect(ran).toEqual(["outer", "inner"]);
  });
});

describe("main-thread yields", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("slices record application well inside one frame", () => {
    expect(RECORD_APPLY_SLICE_MS).toBeGreaterThan(0);
    expect(RECORD_APPLY_SLICE_MS).toBeLessThan(16);
    expect(FORMATION_PREPARATION_BUDGET_MS).toBeLessThan(16);
  });

  it("runs after the next frame in a task of its own", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const ran: string[] = [];
    afterNextFrame(() => ran.push("task"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(ran).toEqual([]);
    expect(frames).toHaveLength(1);
    frames[0](0);
    // Not inside the frame callback: the frame finishes drawing first.
    expect(ran).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(ran).toEqual(["task"]);
  });

  it("runs once when the frame and the fallback timer both fire", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    let ran = 0;
    afterNextFrame(() => ran++);
    // No frame comes (a hidden or throttled page): the fallback runs it.
    vi.advanceTimersByTime(FRAME_WAIT_FALLBACK_MS);
    expect(ran).toBe(1);
    frames[0](0);
    vi.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(ran).toBe(1);
  });

  it("does not wait for frames where there are none", async () => {
    vi.stubGlobal("requestAnimationFrame", undefined);
    await expect(yieldToNextFrame()).resolves.toBeUndefined();
  });
});
