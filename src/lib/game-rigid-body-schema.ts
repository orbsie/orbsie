import { z } from "zod";
import type { Entity } from "./protocol";

export const GAME_RIGID_BODY_TICK_SECONDS = 1 / 60;

export const GAME_RIGID_BODY_LIMITS = Object.freeze({
  maxBodies: 32,
  maxCoordinate: 128,
  minColliderSize: 0.05,
  maxColliderSize: 24,
  maxGravity: 32,
  minMass: 0.25,
  maxMass: 64,
  maxImpulsesPerTick: 8,
  maxImpulseComponent: 4,
});

function boundedNumber(min: number, max: number) {
  return z.number().min(min).max(max);
}

function vector(component: ReturnType<typeof boundedNumber>) {
  return z.tuple([component, component, component]);
}

const id = z.string().regex(/^[\w-]{1,80}$/);
const position = vector(
  boundedNumber(
    -GAME_RIGID_BODY_LIMITS.maxCoordinate,
    GAME_RIGID_BODY_LIMITS.maxCoordinate,
  ),
);
const size = boundedNumber(
  GAME_RIGID_BODY_LIMITS.minColliderSize,
  GAME_RIGID_BODY_LIMITS.maxColliderSize,
);
const friction = boundedNumber(0, 1).default(0.5);
const collider = z.discriminatedUnion("shape", [
  z.strictObject({
    shape: z.literal("box"),
    halfExtents: vector(size),
    friction,
  }),
  z.strictObject({ shape: z.literal("sphere"), radius: size, friction }),
]);
const body = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("fixed"),
    id,
    position,
    collider: collider.optional(),
    sensor: z.boolean().default(false),
  }),
  z.strictObject({
    type: z.literal("dynamic"),
    id,
    position,
    collider,
    mass: boundedNumber(
      GAME_RIGID_BODY_LIMITS.minMass,
      GAME_RIGID_BODY_LIMITS.maxMass,
    ).default(1),
  }),
]);
const hinge = z.strictObject({
  type: z.literal("revolute"),
  fixedBodyId: id,
  dynamicBodyId: id,
  fixedAnchor: position,
  dynamicAnchor: position,
  axis: z.enum(["x", "y", "z"]),
  // Radians relative to the initial, axis-aligned pose.
  limits: z
    .tuple([boundedNumber(-Math.PI, 0), boundedNumber(0, Math.PI)])
    .refine(
      ([lower, upper]) => lower < upper,
      "Hinge limits need a nonzero range.",
    )
    .optional(),
});

export const gameRigidBodySceneSchema = z
  .strictObject({
    version: z.literal(1),
    gravity: vector(
      boundedNumber(
        -GAME_RIGID_BODY_LIMITS.maxGravity,
        GAME_RIGID_BODY_LIMITS.maxGravity,
      ),
    ).default([0, -9.81, 0]),
    bodies: z.array(body).min(1).max(GAME_RIGID_BODY_LIMITS.maxBodies),
    hinge: hinge.optional(),
  })
  .superRefine((scene, ctx) => {
    const bodies = new Map<string, GameRigidBodyDefinition>();
    scene.bodies.forEach((body, index) => {
      if (bodies.has(body.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["bodies", index, "id"],
          message: "Body IDs must be unique.",
        });
      }
      bodies.set(body.id, body);
      if (body.type === "fixed" && !body.collider) {
        if (body.sensor || body.id !== scene.hinge?.fixedBodyId) {
          ctx.addIssue({
            code: "custom",
            path: ["bodies", index, "collider"],
            message: "Only a fixed hinge anchor may omit its collider.",
          });
        }
      }
    });

    if (!scene.hinge) return;
    const { fixedBodyId, dynamicBodyId, fixedAnchor, dynamicAnchor } =
      scene.hinge;
    const fixed = bodies.get(fixedBodyId);
    const dynamic = bodies.get(dynamicBodyId);
    if (fixed?.type !== "fixed" || fixed.sensor) {
      ctx.addIssue({
        code: "custom",
        path: ["hinge", "fixedBodyId"],
        message: "The hinge needs a fixed body without a sensor.",
      });
    }
    if (dynamic?.type !== "dynamic") {
      ctx.addIssue({
        code: "custom",
        path: ["hinge", "dynamicBodyId"],
        message: "The hinge needs a dynamic body.",
      });
    }
    if (
      fixed &&
      dynamic &&
      fixedAnchor.some(
        (coordinate, index) =>
          Math.abs(
            fixed.position[index] +
              coordinate -
              (dynamic.position[index] + dynamicAnchor[index]),
          ) > 0.0001,
      )
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["hinge", "dynamicAnchor"],
        message: "Both local hinge anchors must meet in world space.",
      });
    }
  });

export const gameRigidBodyImpulseVectorSchema = vector(
  boundedNumber(
    -GAME_RIGID_BODY_LIMITS.maxImpulseComponent,
    GAME_RIGID_BODY_LIMITS.maxImpulseComponent,
  ),
);
const impulse = z.strictObject({
  bodyId: id,
  impulse: gameRigidBodyImpulseVectorSchema,
});

export const gameRigidBodyStepSchema = z
  .strictObject({
    impulses: z.array(impulse).max(GAME_RIGID_BODY_LIMITS.maxImpulsesPerTick),
  })
  .superRefine(({ impulses }, ctx) => {
    const bodyIds = new Set<string>();
    impulses.forEach(({ bodyId }, index) => {
      if (bodyIds.has(bodyId)) {
        ctx.addIssue({
          code: "custom",
          path: ["impulses", index, "bodyId"],
          message: "Apply at most one impulse per body per tick.",
        });
      }
      bodyIds.add(bodyId);
    });
  });

export type GameRigidBodyScene = z.input<typeof gameRigidBodySceneSchema>;
export type GameRigidBodyDefinition = z.output<typeof body>;
export type GameRigidBodyStep = z.input<typeof gameRigidBodyStepSchema>;

/** Keep the authored pose and the rendered scene aligned with the physics body. */
export function validateGameRigidBodyEntities(
  scene: GameRigidBodyScene,
  entities: readonly Entity[],
): void {
  const entityById = new Map(entities.map((entity) => [entity.id, entity]));
  for (const body of scene.bodies) {
    const entity = entityById.get(body.id);
    if (
      !entity ||
      entity.stage !== "ready" ||
      !entity.geometry ||
      entity.geometry.detail === "coarse"
    ) {
      throw new Error(`Rigid body "${body.id}" needs a ready scene object.`);
    }
    if (
      entity.parentId ||
      entity.attachment ||
      entity.rotation?.some((component) => component !== 0) ||
      body.position.some(
        (coordinate, axis) => coordinate !== entity.position[axis],
      )
    ) {
      throw new Error(
        `Rigid body "${body.id}" needs a root-level, unrotated object with a matching position.`,
      );
    }
    const behavior = entity.behavior?.type;
    const sensor = body.type === "fixed" && body.sensor;
    if (
      behavior &&
      behavior !== "static" &&
      (sensor || (behavior !== "solid" && behavior !== "bounce"))
    ) {
      throw new Error(
        `Rigid body "${body.id}" has an incompatible object behavior.`,
      );
    }
  }
}
