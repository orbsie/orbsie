import type {
  EventQueue,
  RigidBody,
  Vector,
  World,
} from "@dimforge/rapier3d-deterministic-compat";
import {
  GAME_RIGID_BODY_TICK_SECONDS,
  gameRigidBodySceneSchema,
  gameRigidBodyStepSchema,
} from "./game-rigid-body-schema";

export { GAME_RIGID_BODY_TICK_SECONDS } from "./game-rigid-body-schema";

type Vec3 = readonly [number, number, number];
type Rotation = readonly [number, number, number, number];
type Rapier = typeof import("@dimforge/rapier3d-deterministic-compat");

export type GameRigidBodyPose = Readonly<{
  id: string;
  position: Vec3;
  rotation: Rotation;
  linearVelocity: Vec3;
  angularVelocity: Vec3;
}>;

export type GameRigidBodyEvent = Readonly<{
  kind: "contact" | "sensor";
  transition: "begin" | "end";
  firstId: string;
  secondId: string;
}>;

export type GameRigidBodyFrame = Readonly<{
  tick: number;
  bodies: readonly GameRigidBodyPose[];
  events: readonly GameRigidBodyEvent[];
}>;

export type GameRigidBodyCheckpoint = Readonly<{ tick: number }>;

const checkpoints = new WeakMap<
  GameRigidBodyCheckpoint,
  {
    sceneKey: string;
    world: Uint8Array;
    events: readonly GameRigidBodyEvent[];
  }
>();

let rapierReady: Promise<Rapier> | undefined;

function loadRapier() {
  rapierReady ??= import("@dimforge/rapier3d-deterministic-compat")
    .then(async (rapier) => {
      await rapier.init();
      return rapier;
    })
    .catch((error: unknown) => {
      rapierReady = undefined;
      throw error;
    });
  return rapierReady;
}

function compareIds(first: string, second: string) {
  return first < second ? -1 : first > second ? 1 : 0;
}

// JSON scene keys and Rapier initialization must agree on signed zero.
function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function toVector([x, y, z]: Vec3): Vector {
  return { x: normalizeZero(x), y: normalizeZero(y), z: normalizeZero(z) };
}

function toTuple({ x, y, z }: Vector): Vec3 {
  return [x, y, z];
}

function readPose(id: string, body: RigidBody): GameRigidBodyPose {
  const { x, y, z, w } = body.rotation();
  return {
    id,
    position: toTuple(body.translation()),
    rotation: [x, y, z, w],
    linearVelocity: toTuple(body.linvel()),
    angularVelocity: toTuple(body.angvel()),
  };
}

/** Isolated rigid-body experiment. Scene coordinates are meters and Y is up. */
export class GameRigidBodySession {
  private tick = 0;
  private events: readonly GameRigidBodyEvent[] = [];

  private constructor(
    private readonly rapier: Rapier,
    private world: World | undefined,
    private readonly queue: EventQueue,
    private readonly sceneKey: string,
    private readonly bodies: ReadonlyMap<string, number>,
    private readonly dynamicIds: ReadonlySet<string>,
    private readonly colliders: ReadonlyMap<
      number,
      { id: string; sensor: boolean }
    >,
  ) {}

  static async create(input: unknown): Promise<GameRigidBodySession> {
    const scene = gameRigidBodySceneSchema.parse(input);
    scene.bodies.sort((first, second) => compareIds(first.id, second.id));
    const rapier = await loadRapier();
    const world = new rapier.World(toVector(scene.gravity));
    let queue: EventQueue | undefined;
    try {
      world.timestep = GAME_RIGID_BODY_TICK_SECONDS;
      queue = new rapier.EventQueue(true);
      const bodies = new Map<string, number>();
      const dynamicIds = new Set<string>();
      const colliders = new Map<number, { id: string; sensor: boolean }>();

      for (const definition of scene.bodies) {
        const dynamic = definition.type === "dynamic";
        const bodyDesc = dynamic
          ? rapier.RigidBodyDesc.dynamic().setCcdEnabled(true)
          : rapier.RigidBodyDesc.fixed();
        const { x, y, z } = toVector(definition.position);
        const body = world.createRigidBody(bodyDesc.setTranslation(x, y, z));
        bodies.set(definition.id, body.handle);
        if (dynamic) dynamicIds.add(definition.id);

        const { collider } = definition;
        if (!collider) continue;
        const desc =
          collider.shape === "box"
            ? rapier.ColliderDesc.cuboid(...collider.halfExtents)
            : rapier.ColliderDesc.ball(collider.radius);
        const sensor = !dynamic && definition.sensor;
        desc
          .setActiveEvents(rapier.ActiveEvents.COLLISION_EVENTS)
          .setSensor(sensor)
          .setFriction(normalizeZero(collider.friction));
        if (dynamic) desc.setMass(definition.mass);
        const handle = world.createCollider(desc, body).handle;
        colliders.set(handle, { id: definition.id, sensor });
      }

      const { hinge } = scene;
      if (hinge) {
        const axis = { x: 0, y: 0, z: 0 };
        axis[hinge.axis] = 1;
        // The schema verifies both body references and their types.
        const joint = world.createImpulseJoint(
          rapier.JointData.revolute(
            toVector(hinge.fixedAnchor),
            toVector(hinge.dynamicAnchor),
            axis,
          ),
          world.getRigidBody(bodies.get(hinge.fixedBodyId)!),
          world.getRigidBody(bodies.get(hinge.dynamicBodyId)!),
          true,
        );
        joint.setContactsEnabled(false);
        if (!(joint instanceof rapier.RevoluteImpulseJoint)) {
          throw new Error("Rapier did not create a revolute joint.");
        }
        if (hinge.limits) {
          const [lower, upper] = hinge.limits;
          joint.setLimits(normalizeZero(lower), normalizeZero(upper));
        }
      }

      return new GameRigidBodySession(
        rapier,
        world,
        queue,
        JSON.stringify(scene),
        bodies,
        dynamicIds,
        colliders,
      );
    } catch (error) {
      queue?.free();
      world.free();
      throw error;
    }
  }

  frame(): GameRigidBodyFrame {
    const world = this.requireWorld();
    return {
      tick: this.tick,
      bodies: Array.from(this.bodies, ([id, handle]) =>
        readPose(id, world.getRigidBody(handle)),
      ),
      events: this.events.map((event) => ({ ...event })),
    };
  }

  /** Applies all validated impulses before advancing exactly one tick. */
  step(input: unknown = { impulses: [] }): GameRigidBodyFrame {
    const world = this.requireWorld();
    const { impulses } = gameRigidBodyStepSchema.parse(input);
    for (const { bodyId } of impulses) {
      if (!this.dynamicIds.has(bodyId)) {
        throw new Error(`Impulse target "${bodyId}" must be a dynamic body.`);
      }
    }
    impulses.sort((first, second) => compareIds(first.bodyId, second.bodyId));
    for (const { bodyId, impulse } of impulses) {
      world
        .getRigidBody(this.bodies.get(bodyId)!)
        .applyImpulse(toVector(impulse), true);
    }
    world.step(this.queue);

    const events: GameRigidBodyEvent[] = [];
    this.queue.drainCollisionEvents((firstHandle, secondHandle, started) => {
      const first = this.colliders.get(firstHandle);
      const second = this.colliders.get(secondHandle);
      if (!first || !second) {
        throw new Error(
          "Received a collision for an unknown rigid-body collider.",
        );
      }
      const [firstId, secondId] =
        compareIds(first.id, second.id) < 0
          ? [first.id, second.id]
          : [second.id, first.id];
      events.push({
        kind: first.sensor || second.sensor ? "sensor" : "contact",
        transition: started ? "begin" : "end",
        firstId,
        secondId,
      });
    });
    this.events = events.sort(
      (first, second) =>
        compareIds(first.firstId, second.firstId) ||
        compareIds(first.secondId, second.secondId),
    );
    this.tick += 1;
    return this.frame();
  }

  /** Captures solver state in an opaque, in-memory token tied to this scene. */
  checkpoint(): GameRigidBodyCheckpoint {
    const checkpoint = Object.freeze({ tick: this.tick });
    checkpoints.set(checkpoint, {
      sceneKey: this.sceneKey,
      world: this.requireWorld().takeSnapshot(),
      events: this.events,
    });
    return checkpoint;
  }

  restore(checkpoint: GameRigidBodyCheckpoint): GameRigidBodyFrame {
    const previous = this.requireWorld();
    const record = checkpoints.get(checkpoint);
    if (!record || record.sceneKey !== this.sceneKey) {
      throw new Error("Checkpoint must come from the same rigid-body scene.");
    }

    const restored = this.rapier.World.restoreSnapshot(record.world);
    if (!restored) throw new Error("Rapier could not restore the checkpoint.");

    this.world = restored;
    previous.free();
    this.tick = checkpoint.tick;
    this.events = record.events;
    return this.frame();
  }

  dispose(): void {
    if (!this.world) return;
    this.world.free();
    this.world = undefined;
    this.queue.free();
  }

  private requireWorld(): World {
    if (!this.world) throw new Error("Rigid-body session has been disposed.");
    return this.world;
  }
}
