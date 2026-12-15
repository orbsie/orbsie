import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { runGameVerification } from "../src/lib/authoring-playtest";
import { PLAYER_GROUND_CENTER_Y } from "../src/lib/game-program";
import type { GameVerificationPlan } from "../src/lib/game-verification-plan";
import {
  INTERACTIVE_GAMEPLAY_OPTIONS,
  stepGameplay,
  type PlayerState,
} from "../src/lib/gameplay";
import { blankProject, projectSchema } from "../src/lib/protocol";

// Jump forgiveness is for a person playing. Verification (the authoring
// playtest and its traversal witnesses, level connectivity, contact budgets)
// must keep stepping the strict rules, or it would accept gaps only coyote
// time can clear.

const root = path.resolve(__dirname, "..");
const SOURCE = /\.(?:[cm]?[jt]s|tsx)$/;

function sourceFiles(directory: string): string[] {
  return readdirSync(path.join(root, directory), { withFileTypes: true })
    .flatMap((entry) => {
      const relative = path.posix.join(directory, entry.name);
      if (entry.isDirectory())
        return entry.name === "node_modules" ? [] : sourceFiles(relative);
      return SOURCE.test(entry.name) ? [relative] : [];
    })
    .sort();
}

it("lets only the interactive play loops opt into jump forgiveness", () => {
  const optIn =
    /\bINTERACTIVE_GAMEPLAY_OPTIONS\b|\bINTERACTIVE_JUMP_FORGIVENESS\b|\bjumpForgiveness\b/;
  const users = [...sourceFiles("src"), ...sourceFiles("scripts")].filter(
    (file) => optIn.test(readFileSync(path.join(root, file), "utf8")),
  );
  expect(users).toEqual([
    "src/components/software-world.tsx",
    "src/components/world.tsx",
    "src/lib/gameplay.ts",
  ]);
});

/** A tap on the first frame, while the player drops the last few cm. */
const SPAWN_HEIGHT = 0.05;
const TAP_THEN_WAIT = [
  { frames: 1, held: ["jump" as const] },
  { frames: 30, held: [] },
];

it("does not buffer a jump pressed just before landing in verification", async () => {
  // The same tap launches once interactive play buffers it, and never under
  // the strict rules: the check below is only meaningful if both hold.
  const launches = (options?: typeof INTERACTIVE_GAMEPLAY_OPTIONS) => {
    let state: PlayerState = {
      position: [0, PLAYER_GROUND_CENTER_Y + SPAWN_HEIGHT, 0],
      velocityY: 0,
    };
    let count = 0;
    for (let frame = 0; frame < 31; frame += 1) {
      const step = stepGameplay(
        state,
        { x: 0, z: 0, jump: frame === 0 },
        [],
        [],
        frame / 60,
        1 / 60,
        undefined,
        undefined,
        undefined,
        options,
      );
      if (step.jumped) count += 1;
      state = step;
    }
    return count;
  };
  expect(launches()).toBe(0);
  expect(launches(INTERACTIVE_GAMEPLAY_OPTIONS)).toBe(1);

  const plan: GameVerificationPlan = {
    version: 1,
    cases: [{ id: "tap", segments: TAP_THEN_WAIT, checks: [{ type: "jump" }] }],
  };
  const project = projectSchema.parse({
    ...blankProject(),
    game: {
      variables: [],
      rules: [],
      spawn: [0, PLAYER_GROUND_CENTER_Y + SPAWN_HEIGHT, 0],
    },
  });
  const result = await runGameVerification(
    project,
    plan,
    AbortSignal.timeout(3000),
  );
  expect(result.cases[0]?.checks).toEqual([{ type: "jump", status: "failed" }]);
});
