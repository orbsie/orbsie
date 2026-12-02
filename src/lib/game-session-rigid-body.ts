import { Euler, Quaternion } from "three";
import type {
  GameProgramEntityOverride,
  GameProgramImpulse,
  GameProgramVec3,
} from "./game-program";
import {
  GAME_RIGID_BODY_LIMITS,
  GAME_RIGID_BODY_TICK_SECONDS,
  type GameRigidBodyScene,
} from "./game-rigid-body-schema";
import type {
  GameRigidBodyCheckpoint,
  GameRigidBodyEvent,
  GameRigidBodyFrame,
  GameRigidBodySession,
} from "./game-rigid-body";

type GameRigidBodyRuntime = Pick<
  GameRigidBodySession,
  "frame" | "step" | "checkpoint" | "restore" | "dispose"
>;

export type GameRigidBodyFactory = (
  scene: GameRigidBodyScene,
) => Promise<GameRigidBodyRuntime>;

export const loadGameRigidBody: GameRigidBodyFactory = async (scene) => {
  const { GameRigidBodySession } = await import("./game-rigid-body");
  return GameRigidBodySession.create(scene);
};

const STEP_EPSILON = 1e-10;
const { maxImpulseComponent } = GAME_RIGID_BODY_LIMITS;

function clampImpulse(value: number): number {
  return Math.min(maxImpulseComponent, Math.max(-maxImpulseComponent, value));
}

export class GameSessionRigidBody {
  private preparation?: Promise<void>;
  private runtime?: GameRigidBodyRuntime;
  private initial?: GameRigidBodyCheckpoint;
  private disposed = false;
  private remaining = 0;
  private readonly impulses = new Map<string, GameProgramVec3>();
  private readonly dynamicIds: ReadonlySet<string>;
  private readonly overrides = new Map<string, GameProgramEntityOverride>();
  private readonly quaternion = new Quaternion();
  private readonly euler = new Euler();

  constructor(
    private readonly scene: GameRigidBodyScene,
    readonly sceneKey: string,
    private readonly factory: GameRigidBodyFactory,
  ) {
    this.dynamicIds = new Set(
      scene.bodies.filter(({ type }) => type === "dynamic").map(({ id }) => id),
    );
  }

  get ready() {
    return this.runtime !== undefined;
  }

  prepare(): Promise<void> {
    this.preparation ??= Promise.resolve()
      .then(() => this.factory(this.scene))
      .then((runtime) => {
        if (this.disposed) {
          runtime.dispose();
          return;
        }
        try {
          this.initial = runtime.checkpoint();
          this.updateOverrides(runtime.frame());
          this.runtime = runtime;
        } catch (error) {
          runtime.dispose();
          throw error;
        }
      });
    return this.preparation;
  }

  override(entityId: string): GameProgramEntityOverride | undefined {
    return this.overrides.get(entityId);
  }

  queue(impulse: GameProgramImpulse) {
    const previous = this.impulses.get(impulse.bodyId) ?? [0, 0, 0];
    const [x, y, z] = impulse.impulse;
    this.impulses.set(impulse.bodyId, [
      previous[0] + x,
      previous[1] + y,
      previous[2] + z,
    ]);
  }

  advance(dt: number, deliver: (event: GameRigidBodyEvent) => boolean) {
    if (!this.runtime) return;
    this.remaining += dt;
    while (this.remaining + STEP_EPSILON >= GAME_RIGID_BODY_TICK_SECONDS) {
      this.remaining = Math.max(
        0,
        this.remaining - GAME_RIGID_BODY_TICK_SECONDS,
      );
      const impulses = Array.from(this.impulses, ([bodyId, [x, y, z]]) => ({
        bodyId,
        impulse: [clampImpulse(x), clampImpulse(y), clampImpulse(z)],
      }));
      this.impulses.clear();
      const frame = this.runtime.step({ impulses });
      this.updateOverrides(frame);
      if (!frame.events.every(deliver)) return;
    }
  }

  reset(): void {
    this.remaining = 0;
    this.impulses.clear();
    if (this.runtime && this.initial) {
      this.updateOverrides(this.runtime.restore(this.initial));
    }
  }

  dispose(): void {
    this.disposed = true;
    this.runtime?.dispose();
    this.runtime = undefined;
    this.initial = undefined;
    this.overrides.clear();
    this.impulses.clear();
  }

  private updateOverrides(frame: GameRigidBodyFrame) {
    for (const { id, position, rotation } of frame.bodies) {
      if (!this.dynamicIds.has(id)) continue;
      this.quaternion.set(...rotation);
      this.euler.setFromQuaternion(this.quaternion, "XYZ");
      this.overrides.set(id, {
        position: [...position],
        rotation: [this.euler.x, this.euler.y, this.euler.z],
      });
    }
  }
}
