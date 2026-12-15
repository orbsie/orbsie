import { expect, it } from "vitest";
import {
  preflightRequestSignal,
  preflightTimedOut,
} from "../src/lib/submit-preflight";

const BUDGET_MS = 80;
/** A request that answers after `ms` unless its signal aborts first. */
function request(ms: number, signal: AbortSignal) {
  return new Promise<"answered">((resolve, reject) => {
    const timer = setTimeout(() => resolve("answered"), ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

it("gives each request before a build its own time budget", async () => {
  const cancel = new AbortController();
  // Three quick requests take longer than one budget in total.
  const started = performance.now();
  for (let step = 0; step < 3; step++) {
    const signal = preflightRequestSignal(cancel.signal, BUDGET_MS);
    await expect(request(BUDGET_MS * 0.6, signal)).resolves.toBe("answered");
    expect(preflightTimedOut(signal, cancel.signal)).toBe(false);
  }
  expect(performance.now() - started).toBeGreaterThan(BUDGET_MS);
});

it("times out one slow request and tells it apart from Cancel", async () => {
  const cancel = new AbortController();
  const slow = preflightRequestSignal(cancel.signal, BUDGET_MS);
  await expect(request(BUDGET_MS * 4, slow)).rejects.toMatchObject({
    name: "TimeoutError",
  });
  expect(preflightTimedOut(slow, cancel.signal)).toBe(true);

  const cancelled = preflightRequestSignal(cancel.signal, BUDGET_MS);
  const pending = request(BUDGET_MS * 4, cancelled);
  cancel.abort();
  await expect(pending).rejects.toBeDefined();
  expect(cancelled.aborted).toBe(true);
  expect(preflightTimedOut(cancelled, cancel.signal)).toBe(false);
});
