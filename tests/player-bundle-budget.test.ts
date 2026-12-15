import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  MAX_RUNTIME_JS_BYTES,
  PLAYER_RUNTIME_BUDGET_BYTES,
} from "../src/lib/publication-limits";

it("keeps the build budget below the publication verification ceiling", () => {
  expect(PLAYER_RUNTIME_BUDGET_BYTES).toBeLessThan(MAX_RUNTIME_JS_BYTES);
  expect(PLAYER_RUNTIME_BUDGET_BYTES).toBe(
    Math.floor(MAX_RUNTIME_JS_BYTES * 0.9),
  );
});

it("ships a player runtime inside its build budget", () => {
  expect(
    readFileSync("public/player/runtime.js").byteLength,
  ).toBeLessThanOrEqual(PLAYER_RUNTIME_BUDGET_BYTES);
});
