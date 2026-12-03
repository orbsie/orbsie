import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  CampaignPlayback,
  playableCampaign,
} from "../src/lib/campaign-playback";
import {
  restoreCampaignCheckpoint,
  saveCampaignCheckpoint,
} from "../src/lib/campaign-checkpoint";
import { GeneratedGeometryLoader } from "../src/lib/generated-geometry";
import { GameSession } from "../src/lib/game-session";
import { gameProgramSchema, type GameProgram } from "../src/lib/game-program";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import { shouldHandleWorldKeyDown } from "../src/components/software-world";

function createMotionProject(): Project & {
  campaign: NonNullable<Project["campaign"]>;
} {
  const game: GameProgram = gameProgramSchema.parse({
    variables: [{ name: "starts", initial: 0 }],
    modules: [
      {
        id: "progress",
        type: "checkpoints",
        version: 1,
        revision: 1,
        checkpoints: [{ id: "mid", spawn: [2, 0.42, 0] }],
      },
    ],
    rules: [
      {
        id: "start-motions",
        trigger: { type: "start" },
        actions: [
          { type: "add_variable", name: "starts", amount: 1 },
          {
            type: "move_path",
            entityId: "platform",
            points: [
              [0, 0, 0],
              [10, 0, 0],
            ],
            duration: 2,
            loop: true,
          },
          {
            type: "animate_transform",
            entityId: "spinner",
            channel: "rotation",
            mode: "ping-pong",
            keyframes: [
              { seconds: 0, value: [0, 0, 0], easing: "linear" },
              { seconds: 2, value: [0, Math.PI, 0], easing: "linear" },
            ],
          },
          {
            type: "steer_entity",
            entityId: "drone",
            mode: "follow",
            target: { type: "player" },
            speed: 4,
            radius: 0.4,
            range: 40,
            stopDistance: 0.5,
          },
        ],
      },
      {
        id: "reach-mid",
        trigger: { type: "input", action: "up" },
        actions: [
          {
            type: "set_checkpoint",
            moduleId: "progress",
            checkpointId: "mid",
          },
        ],
      },
    ],
  });

  const base = blankProject();
  const project = projectSchema.parse({
    ...base,
    id: "motion-campaign",
    title: "Motion Campaign",
    entities: [
      {
        id: "platform",
        label: "Platform",
        position: [0, 0, 0],
        scale: [2, 0.5, 2],
        color: "#6699cc",
        stage: "ready",
        geometry: { kind: "platform" },
      },
      {
        id: "spinner",
        label: "Spinner",
        position: [0, 1, -3],
        scale: [1, 1, 1],
        color: "#ccaa44",
        stage: "ready",
        geometry: { kind: "crystal" },
      },
      {
        id: "drone",
        label: "Drone",
        position: [0, 0.42, 8],
        scale: [0.8, 0.8, 0.8],
        color: "#cc5566",
        stage: "ready",
        geometry: { kind: "rock" },
      },
    ],
    game,
    campaign: {
      manifest: {
        version: 1,
        startLevelId: "level-1",
        levels: [
          { id: "level-1", label: "Level 1" },
          { id: "level-2", label: "Level 2" },
        ],
        transitions: [
          { id: "next", fromLevelId: "level-1", toLevelId: "level-2" },
        ],
        finishLevelIds: ["level-2"],
        carry: { score: true, moduleIds: [] },
      },
      levels: [],
    },
  });

  if (!playableCampaign(project)) throw new Error("Missing playable campaign.");
  return project;
}

describe("Bug #1: GeneratedGeometryLoader lease hold and ephemeral cleanup", () => {
  it("keeps a newly prepared entry alive past maxCacheEntries until leased", async () => {
    class InstantWorker {
      onmessage?: (event: { data: unknown }) => void;
      onerror?: () => void;
      onmessageerror?: () => void;
      terminate = vi.fn();
      postMessage = vi.fn(() => {
        this.onmessage?.({
          data: {
            attributes: {
              position: {
                array: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
                itemSize: 3,
                normalized: false,
              },
            },
            box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 0 } },
            sphere: { center: { x: 0.5, y: 0.5, z: 0 }, radius: 1 },
            userData: {},
          },
        });
      });
    }
    vi.stubGlobal("window", {});
    vi.stubGlobal("Worker", InstantWorker);
    const loader = new GeneratedGeometryLoader({
      maxCacheEntries: 2,
      resolveBytes: async () => new Uint8Array(20),
    });
    const leases: Awaited<ReturnType<GeneratedGeometryLoader["load"]>>[] = [];
    try {
      leases.push(await loader.load("1".repeat(64)));
      leases.push(await loader.load("2".repeat(64)));
      expect(loader.stats).toMatchObject({ entries: 2, activeLeases: 2 });

      const third = await loader.load("3".repeat(64));
      leases.push(third);
      expect(third.geometry.getAttribute("position").count).toBe(3);
      expect(loader.stats.activeLeases).toBe(3);

      for (const lease of leases) lease.release();
      expect(loader.stats.entries).toBeLessThanOrEqual(2);
      expect(loader.stats.activeLeases).toBe(0);
    } finally {
      for (const lease of leases) lease.release();
      loader.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("disposes an ephemeral entry if its consumer aborts after preparation resolves", async () => {
    let latestWorker:
      | { onmessage?: (event: { data: unknown }) => void }
      | undefined;
    class ManualWorker {
      onmessage?: (event: { data: unknown }) => void;
      onerror?: () => void;
      onmessageerror?: () => void;
      terminate = vi.fn();
      postMessage = vi.fn();
      constructor() {
        latestWorker = this;
      }
    }
    vi.stubGlobal("window", {});
    vi.stubGlobal("Worker", ManualWorker);
    const disposeSpy = vi.spyOn(THREE.BufferGeometry.prototype, "dispose");
    const loader = new GeneratedGeometryLoader({
      maxCacheBytes: 1,
      resolveBytes: async () => new Uint8Array(20),
    });
    try {
      const controller = new AbortController();
      const pending = loader.load("4".repeat(64), {
        signal: controller.signal,
      });
      await vi.waitFor(() => expect(latestWorker).toBeDefined());

      latestWorker!.onmessage?.({
        data: {
          attributes: {
            position: {
              array: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
              itemSize: 3,
              normalized: false,
            },
          },
          box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 0 } },
          sphere: { center: { x: 0.5, y: 0.5, z: 0 }, radius: 1 },
          userData: {},
        },
      });
      // Allow #start() to finish creating the ephemeral entry before load() leases it.
      await Promise.resolve();
      controller.abort();

      await expect(pending).rejects.toMatchObject({ code: "aborted" });
      expect(disposeSpy).toHaveBeenCalledTimes(1);
      expect(loader.stats).toEqual({
        entries: 0,
        bytes: 0,
        pending: 0,
        activeLeases: 0,
      });
    } finally {
      disposeSpy.mockRestore();
      loader.dispose();
      vi.unstubAllGlobals();
    }
  });
});

describe("Bug #2: checkpoint persistence for active motions", () => {
  it("preserves move_path, animate_transform, and steer_entity across suspend/resume and JSON restore", () => {
    const project = createMotionProject();
    let persisted: unknown;
    let runCounter = 0;
    const makePlayback = (saved?: unknown) =>
      new CampaignPlayback(
        project,
        saved,
        () => `run-${++runCounter}`,
        (next) => {
          persisted = JSON.parse(JSON.stringify(next));
        },
        (_playback, _view, apply) => apply(),
      );

    const playback = makePlayback();
    const view1 = playback.view!;
    const session1 = new GameSession();
    session1.sync(
      view1.project.id,
      view1.project.game,
      view1.attempt,
      view1.entry,
      view1.checkpoint,
    );

    const playerPos: [number, number, number] = [0, 0.42, 0];
    // Fire "start" rule and advance motions partway.
    session1.advance(0.04);
    session1.advanceWorld(view1.project, playerPos, 0.04, 0.04);
    session1.advance(0.04);
    session1.advanceWorld(view1.project, playerPos, 0.04, 0.08);
    // Hit checkpoint via "up".
    session1.advance(0.04, ["up"]);
    session1.advanceWorld(view1.project, playerPos, 0.04, 0.12);

    const checkpoint = session1.takeCheckpointUpdate();
    expect(checkpoint).toBeDefined();
    expect(checkpoint?.firedRuleIds).toEqual(["start-motions"]);
    expect(checkpoint?.pathStates?.platform?.elapsed).toBeCloseTo(0.12);
    expect(checkpoint?.animations?.["spinner:rotation"]?.elapsed).toBeCloseTo(
      0.12,
    );
    expect(checkpoint?.steering?.drone).toMatchObject({
      type: "steer_entity",
      entityId: "drone",
      mode: "follow",
    });

    const platformXAtCheckpoint =
      session1.state?.entityOverrides.platform?.position?.[0] ?? 0;
    const spinnerYAtCheckpoint =
      session1.state?.entityOverrides.spinner?.rotation?.[1] ?? 0;
    const droneZAtCheckpoint =
      session1.state?.entityOverrides.drone?.position?.[2] ?? 8;
    expect(platformXAtCheckpoint).toBeGreaterThan(0);
    expect(spinnerYAtCheckpoint).toBeGreaterThan(0);
    expect(droneZAtCheckpoint).toBeLessThan(8);

    // Mutating the checkpoint snapshot must not alias live session state.
    checkpoint!.pathStates!.platform.points[0][0] = 999;
    expect(session1.state?.pathStates.platform.points[0][0]).toBe(0);
    checkpoint!.pathStates!.platform.points[0][0] = 0;

    view1.onCheckpoint(checkpoint!);

    // 1. Test suspend + resume on the same CampaignPlayback instance.
    playback.suspend();
    const suspendedView = playback.view!;
    expect(suspendedView.checkpoint).toBeDefined();
    const resumedAfterSuspend = new GameSession();
    resumedAfterSuspend.sync(
      suspendedView.project.id,
      suspendedView.project.game,
      suspendedView.attempt,
      suspendedView.entry,
      suspendedView.checkpoint,
    );
    resumedAfterSuspend.advance(0.04);
    resumedAfterSuspend.advanceWorld(
      suspendedView.project,
      playerPos,
      0.04,
      0.16,
    );
    // Start rule did not re-fire, yet all three motions kept moving from checkpoint.
    expect(resumedAfterSuspend.state?.variables.starts).toBe(1);
    expect(
      resumedAfterSuspend.state?.entityOverrides.platform?.position?.[0],
    ).toBeGreaterThan(platformXAtCheckpoint);
    expect(
      resumedAfterSuspend.state?.entityOverrides.spinner?.rotation?.[1],
    ).toBeGreaterThan(spinnerYAtCheckpoint);
    expect(
      resumedAfterSuspend.state?.entityOverrides.drone?.position?.[2],
    ).toBeLessThan(droneZAtCheckpoint);

    // 2. Test full JSON save-and-restore into a fresh CampaignPlayback + GameSession.
    const restoredPlayback = makePlayback(persisted);
    const restoredView = restoredPlayback.view!;
    const session2 = new GameSession();
    session2.sync(
      restoredView.project.id,
      restoredView.project.game,
      restoredView.attempt,
      restoredView.entry,
      restoredView.checkpoint,
    );
    expect(session2.checkpointSpawn).toEqual([2, 0.42, 0]);

    session2.advance(0.04);
    session2.advanceWorld(restoredView.project, playerPos, 0.04, 0.16);

    expect(session2.state?.variables.starts).toBe(1);
    expect(
      session2.state?.entityOverrides.platform?.position?.[0],
    ).toBeGreaterThan(platformXAtCheckpoint);
    expect(
      session2.state?.entityOverrides.spinner?.rotation?.[1],
    ).toBeGreaterThan(spinnerYAtCheckpoint);
    expect(
      session2.state?.entityOverrides.drone?.position?.[2],
    ).toBeLessThan(droneZAtCheckpoint);
  });

  it("stays backward compatible with older checkpoints lacking motion fields and rejects malformed motion data", () => {
    const project = createMotionProject();
    const legacySaved = saveCampaignCheckpoint(project, {
      checkpoint: { moduleId: "progress", checkpointId: "mid" },
      collected: [],
      score: 5,
      variables: { starts: 1 },
      modules: {
        progress: { type: "checkpoints", active: "mid", respawns: {} },
      },
      firedRuleIds: ["start-motions"],
      entityOverrides: {},
      elapsed: 1,
      timerElapsed: {},
    });

    const restored = restoreCampaignCheckpoint(project, legacySaved);
    expect(restored).toBeDefined();
    const session = new GameSession();
    session.sync(project.id, project.game, 1, undefined, restored!.seed);
    expect(session.state?.pathStates).toEqual({});
    expect(session.state?.animations).toBeUndefined();
    expect(session.state?.steering).toBeUndefined();
    expect(() => session.advance(0.04)).not.toThrow();

    // Reject unknown entity in pathStates.
    const badPath = {
      ...legacySaved,
      state: {
        ...legacySaved.state,
        pathStates: {
          ghost: {
            points: [
              [0, 0, 0],
              [1, 0, 0],
            ],
            duration: 1,
            loop: false,
            elapsed: 0.5,
          },
        },
      },
    };
    expect(restoreCampaignCheckpoint(project, badPath)).toBeUndefined();

    // Reject mismatched animation key vs action entityId:channel.
    const badAnim = {
      ...legacySaved,
      state: {
        ...legacySaved.state,
        animations: {
          "spinner:scale": {
            action: {
              type: "animate_transform",
              entityId: "spinner",
              channel: "rotation",
              mode: "once",
              keyframes: [
                { seconds: 0, value: [0, 0, 0], easing: "linear" },
                { seconds: 1, value: [0, 1, 0], easing: "linear" },
              ],
            },
            elapsed: 0.2,
          },
        },
      },
    };
    expect(restoreCampaignCheckpoint(project, badAnim)).toBeUndefined();

    // Reject mismatched steering key vs entityId.
    const badSteer = {
      ...legacySaved,
      state: {
        ...legacySaved.state,
        steering: {
          platform: {
            type: "steer_entity",
            entityId: "drone",
            mode: "follow",
            target: { type: "player" },
            speed: 2,
            radius: 0.5,
            range: 10,
            stopDistance: 1,
          },
        },
      },
    };
    expect(restoreCampaignCheckpoint(project, badSteer)).toBeUndefined();
  });
});

describe("Bug #12: world keyboard listener guard", () => {
  function keyEvent(
    overrides: Partial<{
      key: string;
      target: EventTarget | null;
      ctrlKey: boolean;
      metaKey: boolean;
      altKey: boolean;
    }> = {},
  ) {
    return {
      key: "ArrowUp",
      target: null,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      ...overrides,
    };
  }

  it("ignores keydowns when not playing and ignores modified shortcuts", () => {
    expect(shouldHandleWorldKeyDown(keyEvent({ key: "ArrowUp" }), false)).toBe(
      false,
    );
    expect(shouldHandleWorldKeyDown(keyEvent({ key: " " }), false)).toBe(false);
    expect(
      shouldHandleWorldKeyDown(keyEvent({ key: "w", ctrlKey: true }), true),
    ).toBe(false);
    expect(
      shouldHandleWorldKeyDown(
        keyEvent({ key: "ArrowLeft", metaKey: true }),
        true,
      ),
    ).toBe(false);
    expect(
      shouldHandleWorldKeyDown(
        keyEvent({ key: "ArrowRight", altKey: true }),
        true,
      ),
    ).toBe(false);
  });

  it("handles gameplay keys while playing and safely checks Element targets", () => {
    class FakeElement {
      constructor(
        readonly tagName: string,
        private readonly inButton = false,
        private readonly isTextEntry = false,
      ) {}
      closest(selector: string) {
        if (selector === "button") return this.inButton ? this : null;
        if (selector.includes("input")) return this.isTextEntry ? this : null;
        return null;
      }
    }
    vi.stubGlobal("Element", FakeElement);
    try {
      // Non-Element targets (e.g. window / document without .closest) must not throw.
      const windowLikeTarget = {} as EventTarget;
      expect(
        shouldHandleWorldKeyDown(
          keyEvent({ key: "ArrowUp", target: windowLikeTarget }),
          true,
        ),
      ).toBe(true);
      expect(
        shouldHandleWorldKeyDown(keyEvent({ key: " ", target: null }), true),
      ).toBe(true);

      const button = new FakeElement(
        "BUTTON",
        true,
        false,
      ) as unknown as EventTarget;
      const div = new FakeElement(
        "DIV",
        false,
        false,
      ) as unknown as EventTarget;
      const input = new FakeElement(
        "INPUT",
        false,
        true,
      ) as unknown as EventTarget;

      expect(
        shouldHandleWorldKeyDown(keyEvent({ key: " ", target: button }), true),
      ).toBe(false);
      expect(
        shouldHandleWorldKeyDown(
          keyEvent({ key: "Enter", target: button }),
          true,
        ),
      ).toBe(false);
      expect(
        shouldHandleWorldKeyDown(
          keyEvent({ key: "ArrowUp", target: button }),
          true,
        ),
      ).toBe(true);
      expect(
        shouldHandleWorldKeyDown(keyEvent({ key: " ", target: div }), true),
      ).toBe(true);
      expect(
        shouldHandleWorldKeyDown(keyEvent({ key: "w", target: input }), true),
      ).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Bug #13: useEntitySurfaceMaterials pending state after failure", () => {
  it("clears pending when surface material loading fails and when it succeeds", async () => {
    let stateValue: unknown;
    let pendingEffect: (() => void | (() => void)) | undefined;
    let loadImpl: (id: string, signal: AbortSignal) => Promise<unknown>;

    vi.resetModules();
    vi.doMock("react", () => ({
      useMemo: <T,>(factory: () => T) => factory(),
      useState: <T,>(initial?: T) => [
        stateValue as T,
        (next: T) => {
          stateValue = next;
        },
      ],
      useEffect: (effect: () => void | (() => void)) => {
        pendingEffect = effect;
      },
    }));
    vi.doMock("../src/lib/surface-material-loader", () => ({
      loadSurfaceMaterial: (id: string, signal: AbortSignal) =>
        loadImpl(id, signal),
    }));

    try {
      const { useEntitySurfaceMaterials } = await import(
        "../src/lib/use-surface-material"
      );

      // 1. Rejection must clear pending so WebGL mesh rebuilds do not freeze.
      loadImpl = async () => {
        throw new Error("network failure");
      };
      const initial = useEntitySurfaceMaterials(undefined, {
        id: "stone.cobble",
      });
      expect(initial.pending).toBe(true);
      expect(initial.error).toBeUndefined();

      const cleanupFail = pendingEffect?.();
      await vi.waitFor(() => expect(stateValue).toBeDefined());

      const afterError = useEntitySurfaceMaterials(undefined, {
        id: "stone.cobble",
      });
      expect(afterError.pending).toBe(false);
      expect(afterError.maps).toBeUndefined();
      expect(afterError.error).toBe(
        "This surface material could not be loaded.",
      );
      if (typeof cleanupFail === "function") cleanupFail();

      // 2. Success also clears pending and returns maps.
      stateValue = undefined;
      const fakeMaps = { diffuse: {} };
      loadImpl = async () => fakeMaps;
      const beforeSuccess = useEntitySurfaceMaterials(undefined, {
        id: "wood.planks",
      });
      expect(beforeSuccess.pending).toBe(true);

      const cleanupSuccess = pendingEffect?.();
      await vi.waitFor(() => expect(stateValue).toBeDefined());

      const afterSuccess = useEntitySurfaceMaterials(undefined, {
        id: "wood.planks",
      });
      expect(afterSuccess.pending).toBe(false);
      expect(afterSuccess.error).toBeUndefined();
      expect(afterSuccess.maps?.get("wood.planks")).toBe(fakeMaps);
      if (typeof cleanupSuccess === "function") cleanupSuccess();
    } finally {
      vi.doUnmock("react");
      vi.doUnmock("../src/lib/surface-material-loader");
      vi.resetModules();
    }
  });
});
