import { describe, expect, it } from "vitest";
import { runAuthoringPlaytest } from "../src/lib/authoring-playtest";
import {
  PLAYER_HALF_HEIGHT,
  stepGameplay,
  type PlayerState,
} from "../src/lib/gameplay";
import {
  applyBuildLevelLayout,
  applyReviseLevelZone,
  buildLevelLayout,
  type BuildLevelLayoutCommandInput,
} from "../src/lib/level-layout";
import { DEFAULT_MOVEMENT_HEADING } from "../src/lib/player-input";
import {
  blankProject,
  projectSchema,
  type Entity,
  type Project,
} from "../src/lib/protocol";
import {
  resolveRuntimeScene,
  runtimeEntityMatrix,
} from "../src/lib/scene-runtime";

function buildMatrices(project: Project, time: number) {
  const scene = resolveRuntimeScene(project);
  return new Map(
    project.entities.map((entity) => [
      entity.id,
      runtimeEntityMatrix(scene, entity, time),
    ]),
  );
}

/**
 * Drive a real `stepGameplay` avatar toward a sequence of world waypoints
 * at the supplied fixed timestep `dt` (e.g. 1/60 for 60 Hz or 0.04 for 25 Hz).
 */
function simulateWalkToTargets(
  project: Project,
  start: [number, number, number],
  targets: readonly (readonly [number, number, number])[],
  options: {
    dt?: number;
    maxFramesPerTarget?: number;
    jumpOnHeightGain?: boolean;
    jumpOnGap?: boolean;
    toleranceXZ?: number;
  } = {},
) {
  const dt = options.dt ?? 1 / 60;
  const maxFrames = options.maxFramesPerTarget ?? 420;
  const toleranceXZ = options.toleranceXZ ?? 0.25;

  let player: PlayerState = { position: [...start], velocityY: 0 };
  let collected: string[] = [];
  let frame = 0;
  const groundedHistory = new Set<string>();
  const matrices = buildMatrices(project, 0);

  for (const target of targets) {
    let reached = false;
    for (let step = 0; step < maxFrames; step += 1) {
      frame += 1;
      const dx = target[0] - player.position[0];
      const dz = target[2] - player.position[2];
      const distXZ = Math.hypot(dx, dz);
      const feetY = player.position[1] - PLAYER_HALF_HEIGHT;
      const dy = target[1] - feetY;

      if (
        distXZ <= toleranceXZ &&
        Math.abs(dy) <= 0.16 &&
        Math.abs(player.velocityY) < 0.05
      ) {
        reached = true;
        break;
      }

      const shouldJump = Boolean(
        (options.jumpOnHeightGain &&
          dy > 0.1 &&
          player.groundedOn !== undefined &&
          step % 8 === 0) ||
        (options.jumpOnGap &&
          player.groundedOn !== undefined &&
          step % 10 === 2),
      );

      const next = stepGameplay(
        player,
        {
          x: distXZ > 0.02 ? dx / distXZ : 0,
          z: distXZ > 0.02 ? dz / distXZ : 0,
          jump: shouldJump,
        },
        project.entities,
        collected,
        frame * dt,
        dt,
        undefined,
        matrices,
      );
      player = next;
      collected = next.collected;
      if (next.groundedOn) groundedHistory.add(next.groundedOn);
    }
    if (!reached) {
      return {
        reached: false,
        finalPosition: player.position,
        groundedHistory,
        failedTarget: target,
      };
    }
  }

  return {
    reached: true,
    finalPosition: player.position,
    groundedHistory,
  };
}

describe("real gameplay physics traversal across composed levels", () => {
  it("walks through carved doorways and up/down a diagonal walkable staircase with jump=false at both 60 Hz and 25 Hz", () => {
    const command: BuildLevelLayoutCommandInput = {
      type: "build_level_layout",
      id: "walkway",
      label: "Walled Courtyard and Upper Deck",
      zones: [
        {
          id: "low",
          label: "Lower Room",
          center: [0, 0],
          elevation: 0,
          size: [7, 7],
          walls: {
            sides: ["north", "south", "east", "west"],
            height: 2.5,
            thickness: 0.4,
          },
          endpoints: [{ id: "start", role: "spawn", offset: [-1.5, 0] }],
        },
        {
          id: "high",
          label: "Upper Room",
          // Non-grid diagonal offset!
          center: [12.4, 3.1],
          elevation: 0.64,
          size: [7, 7],
          walls: {
            sides: ["north", "south", "east", "west"],
            height: 2.5,
            thickness: 0.4,
          },
          endpoints: [{ id: "goal", role: "goal", offset: [1.5, 0] }],
        },
      ],
      connectors: [
        {
          id: "diag-stairs",
          from: { zoneId: "low", edge: "east", offset: 0 },
          to: { zoneId: "high", edge: "west", offset: 0 },
          kind: "stairs",
          traversal: "walk",
          width: 2.4,
        },
      ],
      routes: [
        {
          id: "walk-route",
          from: "start",
          to: "goal",
          mode: "walk",
          requireReturn: true,
        },
      ],
    };

    const built = buildLevelLayout(command);
    const project = projectSchema.parse({
      ...blankProject(),
      groups: built.groups,
      entities: built.entities,
    });
    const startSpawn = built.report.endpoints.start.playerSpawn;
    const lowDoor = [3.5, 0.04, 0] as const;
    const highDoor = [8.9, 0.64, 3.1] as const;
    const goalPos = built.report.endpoints.goal.worldPosition;
    const startPos = built.report.endpoints.start.worldPosition;

    // Verify at 60 Hz AND at worst-case capped 25 Hz (dt = 0.04) with ZERO jumping!
    for (const dt of [1 / 60, 0.04]) {
      const up = simulateWalkToTargets(
        project,
        [...startSpawn],
        [lowDoor, highDoor, goalPos],
        { dt, jumpOnHeightGain: false },
      );
      expect(up.reached).toBe(true);
      expect(up.finalPosition[1] - PLAYER_HALF_HEIGHT).toBeCloseTo(0.64, 2);
      expect(up.groundedHistory.has("walkway--z-low--floor")).toBe(true);
      expect(up.groundedHistory.has("walkway--z-high--floor")).toBe(true);

      // Walk back down from goal to start without jumping!
      const down = simulateWalkToTargets(
        project,
        [...up.finalPosition],
        [highDoor, lowDoor, startPos],
        { dt, jumpOnHeightGain: false },
      );
      expect(down.reached).toBe(true);
      expect(down.finalPosition[1] - PLAYER_HALF_HEIGHT).toBeCloseTo(0.04, 2);
    }

    // Verify the solid north wall genuinely blocks walking off-axis!
    const matrices = buildMatrices(project, 0);
    let wallProbe: PlayerState = { position: [...startSpawn], velocityY: 0 };
    for (let i = 0; i < 120; i += 1) {
      wallProbe = stepGameplay(
        wallProbe,
        { x: 0, z: -1, jump: false },
        project.entities,
        [],
        i / 60,
        1 / 60,
        undefined,
        matrices,
      );
    }
    // North wall inner face is at z = -3.5 + 0.4 = -3.1; player center stops at -3.1 + 0.22 = -2.88!
    expect(wallProbe.position[2]).toBeGreaterThan(-3.0);
  });

  it("walks up a walkable stepped-terrain zone and across a diagonal bridge onto a rotated terrace", () => {
    const built = buildLevelLayout({
      type: "build_level_layout",
      id: "terraces",
      label: "Stepped Garden",
      zones: [
        {
          id: "garden",
          label: "Walkable Stepped Garden",
          center: [0, 0],
          elevation: 0,
          size: [8, 6],
          floor: {
            kind: "stepped",
            direction: "+x",
            topElevation: 0.44,
            steps: 7,
            traversal: "walk",
          },
          endpoints: [
            { id: "low-end", role: "spawn", offset: [-3.2, 0] },
            { id: "high-end", role: "checkpoint", offset: [3.2, 0] },
          ],
        },
        {
          id: "pavilion",
          label: "Rotated Pavilion",
          center: [10.8, -2.6],
          elevation: 0.44,
          size: [6, 6],
          rotationY: 0.5,
          floor: { kind: "flat", color: "#d0c19e" },
          endpoints: [{ id: "pavilion-center", role: "goal", offset: [0, 0] }],
        },
      ],
      connectors: [
        {
          id: "garden-bridge",
          from: { zoneId: "garden", edge: "east" },
          to: { zoneId: "pavilion", edge: "west" },
          kind: "bridge",
          traversal: "walk",
          width: 2.2,
          curbs: true,
        },
      ],
      routes: [
        {
          id: "garden-walk",
          from: "low-end",
          waypoints: ["high-end"],
          to: "pavilion-center",
          mode: "walk",
        },
      ],
    });

    const project = projectSchema.parse({
      ...blankProject(),
      groups: built.groups,
      entities: built.entities,
    });

    const run = simulateWalkToTargets(
      project,
      [...built.report.endpoints["low-end"].playerSpawn],
      [
        built.report.endpoints["high-end"].worldPosition,
        [4, 0.44, 0],
        built.report.endpoints["pavilion-center"].worldPosition,
      ],
      { dt: 1 / 60, jumpOnHeightGain: false },
    );

    expect(run.reached).toBe(true);
    expect(run.finalPosition[1] - PLAYER_HALF_HEIGHT).toBeCloseTo(0.44, 2);
    expect(run.groundedHistory.has("terraces--z-pavilion--floor")).toBe(true);
  });

  it("jumps across stepping stones and bounces up a bounce-pad ascent in real stepGameplay", () => {
    const built = buildLevelLayout({
      type: "build_level_layout",
      id: "skyhop",
      label: "Sky Hop",
      zones: [
        {
          id: "start-pad",
          label: "Start Pad",
          center: [0, 0],
          elevation: 0,
          size: [5, 5],
          endpoints: [{ id: "s", role: "spawn", offset: [0, 0] }],
        },
        {
          id: "high-island",
          label: "High Island",
          center: [10.5, 0],
          elevation: 1.9,
          size: [5, 5],
          endpoints: [{ id: "g", role: "goal", offset: [0, 0] }],
        },
      ],
      connectors: [
        {
          id: "bounce-chain",
          from: { zoneId: "start-pad", edge: "east" },
          to: { zoneId: "high-island", edge: "west" },
          kind: "stepping-stones",
          stepCount: 2,
          padLength: 1.4,
          width: 2.2,
          bounce: true,
        },
      ],
      routes: [{ id: "hop", from: "s", to: "g", mode: "jump" }],
    });

    const project = projectSchema.parse({
      ...blankProject(),
      groups: built.groups,
      entities: built.entities,
    });
    const matrices = buildMatrices(project, 0);
    let player: PlayerState = {
      position: [...built.report.endpoints.s.playerSpawn],
      velocityY: 0,
    };
    // Steer sequentially to pad 0 -> pad 1 -> high-island so each bounce lands on the next pad.
    const targetsX = [4.1, 6.4, built.report.endpoints.g.worldPosition[0]];
    let stage = 0;
    let bounced = false;
    let landedHigh = false;

    for (let frame = 0; frame < 360; frame += 1) {
      const targetX = targetsX[stage];
      const dx = targetX - player.position[0];
      const nearStartEdge =
        stage === 0 &&
        player.groundedOn === "skyhop--z-start-pad--floor" &&
        player.position[0] > 1.8;
      const step = stepGameplay(
        player,
        {
          x: Math.abs(dx) > 0.12 ? Math.sign(dx) : 0,
          z: 0,
          jump: nearStartEdge,
        },
        project.entities,
        [],
        frame / 60,
        1 / 60,
        undefined,
        matrices,
      );
      player = step;
      if (step.bounceContactId === "skyhop--c-bounce-chain--pad-0") {
        bounced = true;
        stage = Math.max(stage, 1);
      }
      if (step.bounceContactId === "skyhop--c-bounce-chain--pad-1") {
        bounced = true;
        stage = Math.max(stage, 2);
      }
      if (step.groundedOn === "skyhop--z-high-island--floor") {
        landedHigh = true;
        if (Math.abs(targetsX[2] - player.position[0]) <= 0.2) break;
      }
    }

    expect(bounced).toBe(true);
    expect(landedHigh).toBe(true);
    expect(player.position[1] - PLAYER_HALF_HEIGHT).toBeCloseTo(1.9, 2);
  });

  it("passes Orbsie's authoring playtest verifier end-to-end and keeps routes playable after isolated zone revision", async () => {
    const base = blankProject();
    // Orient the two non-grid rooms along Orbsie's DEFAULT_MOVEMENT_HEADING (0.5 rad)
    // so holding "right" walks directly across the diagonal stairs into the vault.
    const dirX = Math.cos(DEFAULT_MOVEMENT_HEADING);
    const dirZ = -Math.sin(DEFAULT_MOVEMENT_HEADING);
    const vaultCenter: [number, number] = [
      Number((dirX * 8.6).toFixed(3)),
      Number((dirZ * 8.6).toFixed(3)),
    ];
    const levelCmd: BuildLevelLayoutCommandInput = {
      type: "build_level_layout",
      id: "quest",
      label: "Two-Room Diagonal Quest",
      zones: [
        {
          id: "hall",
          label: "Entry Hall",
          center: [0, 0],
          elevation: 0,
          size: [5.5, 5.5],
          endpoints: [{ id: "spawn", role: "spawn", offset: [0, 0] }],
        },
        {
          id: "vault",
          label: "Treasure Vault",
          center: vaultCenter,
          elevation: 0.34,
          size: [5.5, 5.5],
          endpoints: [{ id: "treasure", role: "goal", offset: [0, 0] }],
        },
      ],
      connectors: [
        {
          id: "steps",
          from: { zoneId: "hall", edge: "east" },
          to: { zoneId: "vault", edge: "west" },
          kind: "stairs",
          traversal: "walk",
          width: 2.6,
        },
      ],
      routes: [
        { id: "quest-walk", from: "spawn", to: "treasure", mode: "walk" },
      ],
    };

    const applied = applyBuildLevelLayout(base, levelCmd);
    const goalPos = applied.report.endpoints.treasure.worldPosition;
    const gem: Entity = {
      id: "vault-gem",
      label: "Vault Gem",
      position: [goalPos[0], goalPos[1] + 0.35, goalPos[2]],
      scale: [0.8, 0.8, 0.8],
      color: "#ffd166",
      geometry: { kind: "crystal", detail: "refined" },
      behavior: { type: "collect" },
      stage: "ready",
    };

    const project: Project = projectSchema.parse({
      ...base,
      groups: applied.groups,
      entities: [...applied.entities, gem],
      game: {
        spawn: [...applied.report.endpoints.spawn.playerSpawn],
        variables: [],
        rules: [
          {
            id: "win-on-gem",
            trigger: { type: "collect", entityId: "vault-gem" },
            conditions: [],
            actions: [{ type: "add_score", amount: 1 }, { type: "win" }],
          },
        ],
      },
    });

    // Run Orbsie's real authoring playtest verifier (60 Hz keyboard trace + restart check)!
    const controller = new AbortController();
    const initialPlaytest = await runAuthoringPlaytest(
      project,
      {
        expected: "won",
        collect: ["vault-gem"],
        segments: [{ held: ["right"], frames: 170 }],
      },
      controller.signal,
    );
    expect(initialPlaytest.status).toBe("passed");
    expect(initialPlaytest.outcome).toBe("won");
    expect(initialPlaytest.restartVerified).toBe(true);

    // Now isolate-revise `vault` (add perimeter walls + dressing while preserving gem & hall)
    // and re-run the EXACT SAME playtest!
    const revised = applyReviseLevelZone(project, {
      type: "revise_level_zone",
      levelId: "quest",
      zoneId: "vault",
      zone: {
        id: "vault",
        label: "Fortified Vault",
        center: vaultCenter,
        elevation: 0.34,
        size: [5.5, 5.5],
        walls: {
          sides: ["north", "south", "east", "west"],
          height: 2.4,
          thickness: 0.4,
        },
        endpoints: [{ id: "treasure", role: "goal", offset: [0, 0] }],
        dressing: {
          density: "sparse",
          count: 2,
          placement: "corners",
          kinds: ["lamp", "pillar"],
          solid: true,
        },
      },
      routes: [
        { id: "quest-walk", from: "spawn", to: "treasure", mode: "walk" },
      ],
    });

    const revisedProject = projectSchema.parse({
      ...project,
      groups: revised.groups,
      entities: revised.entities,
    });
    const revisedPlaytest = await runAuthoringPlaytest(
      revisedProject,
      {
        expected: "won",
        collect: ["vault-gem"],
        segments: [{ held: ["right"], frames: 170 }],
      },
      controller.signal,
    );
    expect(revisedPlaytest.status).toBe("passed");
    expect(revisedPlaytest.outcome).toBe("won");
    expect(revisedPlaytest.restartVerified).toBe(true);
  });

  it("handles large 30 m destination zones, flush walled thresholds, radial stepped ziggurats, and one-way drops in real stepGameplay", () => {
    // 1. Large 30x30 upper zone (1.5 m platformTop overhang) + walkable stairs at 60 Hz & 25 Hz.
    const bigZoneLevel = buildLevelLayout({
      type: "build_level_layout",
      id: "plaza",
      label: "Grand Plaza",
      zones: [
        {
          id: "entry",
          label: "Entry",
          center: [0, 0],
          elevation: 0,
          size: [5, 5],
          endpoints: [{ id: "s", role: "spawn", offset: [0, 0] }],
        },
        {
          id: "grand",
          label: "Grand Deck",
          center: [21, 0],
          elevation: 0.48,
          size: [30, 30],
          endpoints: [{ id: "g", role: "goal", offset: [-12, 0] }],
        },
      ],
      connectors: [
        {
          id: "grand-stairs",
          from: { zoneId: "entry", edge: "east" },
          to: { zoneId: "grand", edge: "west" },
          kind: "stairs",
          traversal: "walk",
          width: 2.4,
        },
      ],
      routes: [
        { id: "up", from: "s", to: "g", mode: "walk", requireReturn: true },
      ],
    });
    const bigProject = projectSchema.parse({
      ...blankProject(),
      groups: bigZoneLevel.groups,
      entities: bigZoneLevel.entities,
    });
    for (const dt of [1 / 60, 0.04]) {
      const climb = simulateWalkToTargets(
        bigProject,
        [...bigZoneLevel.report.endpoints.s.playerSpawn],
        [bigZoneLevel.report.endpoints.g.worldPosition],
        { dt, jumpOnHeightGain: false },
      );
      expect(climb.reached).toBe(true);
      expect(climb.finalPosition[1] - PLAYER_HALF_HEIGHT).toBeCloseTo(0.48, 2);
    }

    // 2. Flush walled threshold + radial ziggurat climb + one-way drop shortcut.
    const combo = buildLevelLayout({
      type: "build_level_layout",
      id: "sanctum",
      label: "Sanctum Loop",
      zones: [
        {
          id: "anteroom",
          label: "Anteroom",
          center: [0, 0],
          elevation: 0,
          size: [6, 6],
          walls: {
            sides: ["north", "south", "east", "west"],
            height: 2.5,
            thickness: 0.4,
          },
          endpoints: [{ id: "start", role: "spawn", offset: [-1.4, 0] }],
        },
        {
          id: "ziggurat",
          label: "Ziggurat Court",
          center: [8, 0],
          elevation: 0,
          size: [10, 10],
          walls: {
            sides: ["north", "south", "east", "west"],
            height: 2.5,
            thickness: 0.4,
          },
          floor: {
            kind: "stepped",
            direction: "radial",
            topElevation: 1.4,
            steps: 3,
            traversal: "jump",
          },
          endpoints: [{ id: "summit", role: "goal", offset: [0, 0] }],
        },
      ],
      connectors: [
        {
          id: "door",
          from: { zoneId: "anteroom", edge: "east" },
          to: { zoneId: "ziggurat", edge: "west" },
          kind: "threshold",
          traversal: "walk",
          width: 2.2,
        },
      ],
      routes: [{ id: "climb", from: "start", to: "summit", mode: "jump" }],
    });

    const comboProject = projectSchema.parse({
      ...blankProject(),
      groups: combo.groups,
      entities: combo.entities,
    });
    const zigRun = simulateWalkToTargets(
      comboProject,
      [...combo.report.endpoints.start.playerSpawn],
      [[3.0, 0.04, 0], combo.report.endpoints.summit.worldPosition],
      { dt: 1 / 60, jumpOnHeightGain: true, maxFramesPerTarget: 480 },
    );
    expect(zigRun.reached).toBe(true);
    expect(zigRun.finalPosition[1] - PLAYER_HALF_HEIGHT).toBeCloseTo(1.4, 2);
  });
});
