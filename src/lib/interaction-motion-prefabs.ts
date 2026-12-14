import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { z } from "zod";
import { requirePlaybackAsset } from "./asset-playback-catalog";
import {
  CATALOG_CLIP_ID_PATTERN,
  CATALOG_NODE_ID_PATTERN,
} from "./catalog-runtime-profile.mjs";
import type {
  GameProgram,
  GameProgramAction,
  GameProgramRule,
} from "./game-program";
import { gameVerificationPlanSchema } from "./game-verification-plan";
import type { Entity, ModelCommand, Project } from "./protocol";

export const interactionEntityId = z.string().regex(/^[\w-]{1,80}$/);
export const interactionPosition = z.tuple([
  z.number().finite().min(-5000).max(5000),
  z.number().finite().min(-5000).max(5000),
  z.number().finite().min(-5000).max(5000),
]);
export const interactionPrefabFields = {
  version: z.literal(1),
  id: z.string().regex(/^[a-z][a-z0-9-]{0,19}$/),
  targetId: interactionEntityId,
};
const movementDuration = z.number().min(0.25).max(3);
const clipId = z.string().regex(CATALOG_CLIP_ID_PATTERN);

export const characterRouteSchema = z.strictObject({
  kind: z.literal("character-route"),
  ...interactionPrefabFields,
  triggerId: interactionEntityId,
  destination: interactionPosition,
  duration: movementDuration,
  idleClip: clipId,
  walkClip: clipId,
  interactionClip: clipId,
});
export const shuttleSchema = z.strictObject({
  kind: z.literal("shuttle"),
  ...interactionPrefabFields,
  destination: interactionPosition,
  duration: movementDuration,
  seatId: interactionEntityId,
  seatNodeId: z.string().regex(CATALOG_NODE_ID_PATTERN),
  seatPosition: interactionPosition,
});
export const planetSurfaceSchema = z.strictObject({
  kind: z.literal("planet-surface"),
  ...interactionPrefabFields,
  radius: z.number().min(1).max(128),
  anchors: z
    .array(
      z.strictObject({
        entityId: interactionEntityId,
        direction: interactionPosition,
        offset: z.number().min(-0.2).max(2).optional(),
      }),
    )
    .max(8)
    .optional(),
  nightLampId: interactionPrefabFields.id.optional(),
});

type CharacterRoute = z.output<typeof characterRouteSchema>;
type Shuttle = z.output<typeof shuttleSchema>;
type PlanetSurface = z.output<typeof planetSurfaceSchema>;
export type MotionPrefab = CharacterRoute | Shuttle | PlanetSurface;
type Position = [number, number, number];

const routeSuffixes = ["out", "return", "arrive-out", "arrive-home"];
export function motionPrefabRuleSuffixes(kind: MotionPrefab["kind"]) {
  switch (kind) {
    case "character-route":
      return [
        ...routeSuffixes,
        "idle",
        "interact-home",
        "interact-away",
        "finish-home",
        "finish-away",
      ];
    case "shuttle":
      return routeSuffixes;
    case "planet-surface":
      return [];
  }
}

export function motionPrefabEntityIds(spec: MotionPrefab) {
  switch (spec.kind) {
    case "character-route":
      return [spec.targetId, spec.triggerId];
    case "shuttle":
      return [spec.targetId, spec.seatId];
    case "planet-surface":
      return [
        spec.targetId,
        ...(spec.anchors ?? []).map(({ entityId }) => entityId),
      ];
  }
}

export function isMotionPrefab(spec: { kind: string }): spec is MotionPrefab {
  return (
    spec.kind === "character-route" ||
    spec.kind === "shuttle" ||
    spec.kind === "planet-surface"
  );
}

type MotionCompilation = {
  commands: ModelCommand[];
  rules: GameProgramRule[];
  controller?: GameProgram["controller"];
  instructions: string;
};

function routeControls(
  spec: CharacterRoute | Shuttle,
  home: Position,
  prefix: string,
  interactionDuration?: number,
) {
  const name = prefix + "state";
  const motion = prefix + "motion";
  const interaction = prefix + "interact";
  const rules: GameProgramRule[] = [];
  const rule = (
    suffix: string,
    trigger: GameProgramRule["trigger"],
    actions: GameProgramAction[],
    state?: number,
  ) =>
    rules.push({
      id: prefix + suffix,
      trigger,
      conditions:
        state === undefined
          ? []
          : [
              {
                operand: { type: "variable", name },
                comparison: "eq",
                value: state,
              },
            ],
      actions,
    });
  const setState = (value: number): GameProgramAction => ({
    type: "set_variable",
    name,
    value,
  });
  const animate = (clipId: string): GameProgramAction => ({
    type: "set_animation",
    entityId: spec.targetId,
    clipId,
    blendSeconds: 0.15,
  });
  const isCharacter = spec.kind === "character-route";
  const drive = (
    from: Position,
    to: Position,
    state: number,
  ): GameProgramAction[] => [
    {
      type: "move_path",
      entityId: spec.targetId,
      points: [from, to],
      duration: spec.duration,
      loop: false,
    },
    ...(isCharacter ? [animate(spec.walkClip)] : []),
    setState(state),
    { type: "start_countdown", name: motion, seconds: spec.duration },
  ];
  const arrive = (state: number): GameProgramAction[] => [
    ...(isCharacter ? [animate(spec.idleClip)] : []),
    setState(state),
  ];
  rule(
    "out",
    { type: "input", action: isCharacter ? "up" : "right" },
    drive(home, spec.destination, 1),
    0,
  );
  rule(
    "return",
    { type: "input", action: isCharacter ? "down" : "left" },
    drive(spec.destination, home, 3),
    2,
  );
  rule("arrive-out", { type: "countdown", name: motion }, arrive(2), 1);
  rule("arrive-home", { type: "countdown", name: motion }, arrive(0), 3);
  if (isCharacter && interactionDuration !== undefined)
    addCharacterRules(interactionDuration);

  function addCharacterRules(duration: number) {
    if (spec.kind !== "character-route") return;
    const click = { type: "click" as const, entityId: spec.triggerId };
    const showInteraction = (state: number): GameProgramAction[] => [
      animate(spec.interactionClip),
      setState(state),
      { type: "start_countdown", name: interaction, seconds: duration },
    ];
    rule("idle", { type: "start" }, [animate(spec.idleClip)]);
    rule("interact-home", click, showInteraction(4), 0);
    rule("interact-away", click, showInteraction(5), 2);
    rule("finish-home", { type: "countdown", name: interaction }, arrive(0), 4);
    rule("finish-away", { type: "countdown", name: interaction }, arrive(2), 5);
  }
  return rules;
}

function characterClips(spec: CharacterRoute, entity: Entity) {
  const geometry = entity.geometry;
  const clips =
    geometry?.kind === "asset"
      ? requirePlaybackAsset(geometry.assetId).runtimeProfile?.clips
      : undefined;
  const wanted = [spec.idleClip, spec.walkClip, spec.interactionClip];
  if (
    new Set(wanted).size !== 3 ||
    !wanted.every((id) => clips?.some((clip) => clip.id === id))
  )
    throw Error(
      "Choose three distinct admitted idle, walking and interaction clips.",
    );
  const interaction = clips!.find(({ id }) => id === spec.interactionClip)!;
  if (interaction.durationSeconds < 0.2 || interaction.durationSeconds > 6)
    throw Error(
      "Choose an interaction clip lasting between 0.2 and 6 seconds.",
    );
  return interaction;
}

function settled(seconds: number) {
  const frames = Math.ceil(seconds * 60) + 3;
  return Array.from({ length: Math.ceil(frames / 180) }, (_, index) => ({
    frames: Math.min(180, frames - index * 180),
    held: [],
  }));
}

export function motionPrefabVerification(
  spec: MotionPrefab,
  project: Pick<Project, "entities">,
) {
  const entityId = spec.targetId;
  const target = project.entities.find(({ id }) => id === entityId);
  if (spec.kind === "planet-surface") {
    if (!target) throw Error("The planet's visual shell is missing.");
    const anchors = (spec.anchors ?? []).map(
      ({ entityId, direction, offset = 0 }) => {
        const { position, up } = radialPose(
          target.position,
          spec.radius,
          direction,
          offset,
        );
        return { type: "entity-position", entityId, position, up };
      },
    );
    return gameVerificationPlanSchema.parse({
      version: 1,
      cases: [
        {
          id: "walk-planet",
          segments: [{ frames: 24, held: ["up"] }],
          checks: [
            { type: "input-response" },
            { type: "planet-walk", minMeters: 0.5 },
            { type: "restart" },
          ],
        },
        ...(anchors.length
          ? [
              {
                id: "verify-surface-anchors",
                segments: [{ frames: 1, held: [] }],
                checks: anchors,
              },
            ]
          : []),
      ],
    });
  }
  if (!target) throw Error("The prefab's target model is missing.");
  const motionChecks = (minMeters: number) => ({
    type: "entity-moved",
    entityId,
    minMeters,
    inputDependent: true,
  });
  if (spec.kind === "shuttle") {
    const geometry = target.geometry;
    const node =
      geometry?.kind === "asset"
        ? requirePlaybackAsset(geometry.assetId).runtimeProfile?.nodes?.find(
            ({ id }) => id === spec.seatNodeId,
          )
        : undefined;
    const seat = new Vector3(...spec.seatPosition);
    if (node) seat.applyMatrix4(new Matrix4().fromArray(node.restMatrix));
    seat
      .multiply(new Vector3(...target.scale))
      .applyEuler(new Euler(...(target.rotation ?? [0, 0, 0])));
    const seatPosition = seat.add(new Vector3(...spec.destination)).toArray();
    return gameVerificationPlanSchema.parse({
      version: 1,
      cases: [
        {
          id: "depart-with-seat",
          segments: [{ frames: 1, held: ["right"] }, ...settled(spec.duration)],
          checks: [
            { type: "input-response" },
            motionChecks(0.2),
            { ...motionChecks(0.2), entityId: spec.seatId },
            {
              type: "entity-position",
              entityId: spec.seatId,
              position: seatPosition,
            },
            { type: "entity-position", entityId, position: spec.destination },
          ],
        },
        {
          id: "return-to-dock",
          segments: [
            { frames: 1, held: ["right"] },
            ...settled(spec.duration),
            { frames: 1, held: ["left"] },
            ...settled(spec.duration),
          ],
          checks: [
            motionChecks(0.2),
            { type: "entity-position", entityId, position: target.position },
            { type: "restart" },
          ],
        },
      ],
    });
  }

  // Publication can encounter a replaced asset. Preserve a failing runtime
  // clip check if the prior interaction's duration is no longer available.
  const geometry = target.geometry;
  const profile =
    geometry?.kind === "asset"
      ? requirePlaybackAsset(geometry.assetId).runtimeProfile
      : undefined;
  const duration =
    profile?.clips.find(({ id }) => id === spec.interactionClip)
      ?.durationSeconds ?? 0.1;
  const boundedDuration = Math.min(duration, 6);
  const clip = (clipId: string, inputDependent = false) => ({
    type: "catalog-clip",
    entityId,
    clipId,
    inputDependent,
  });
  return gameVerificationPlanSchema.parse({
    version: 1,
    cases: [
      {
        id: "walk-when-directed",
        segments: [
          { frames: 1, held: ["up"] },
          { frames: Math.max(3, Math.floor(spec.duration * 30)), held: [] },
        ],
        checks: [
          { type: "input-response" },
          motionChecks(0.1),
          clip(spec.walkClip, true),
        ],
      },
      {
        id: "stop-at-destination",
        segments: [{ frames: 1, held: ["up"] }, ...settled(spec.duration)],
        checks: [
          { type: "entity-position", entityId, position: spec.destination },
          clip(spec.idleClip),
        ],
      },
      {
        id: "interact-on-click",
        segments: [{ frames: 6, held: [], click: spec.triggerId }],
        checks: [clip(spec.interactionClip, true)],
      },
      {
        id: "return-and-interact",
        segments: [
          { frames: 1, held: ["up"] },
          ...settled(spec.duration),
          { frames: 1, held: ["down"] },
          ...settled(spec.duration),
          { frames: 1, held: [], click: spec.triggerId },
          ...settled(boundedDuration),
        ],
        checks: [
          { type: "entity-position", entityId, position: target.position },
          clip(spec.idleClip),
          { type: "restart" },
        ],
      },
    ],
  });
}

function routeOrigin(target: Entity, destination: Position) {
  if (target.parentId || target.attachment || target.behavior?.type === "move")
    throw Error(
      "Place the motion prefab at the scene root without autonomous motion.",
    );
  const distance = new Vector3(...destination).distanceTo(
    new Vector3(...target.position),
  );
  if (distance < 0.6 || distance > 15)
    throw Error("Choose a route from 0.6 to 15 meters long.");
  return target.position;
}

function radialPose(
  center: Position,
  radius: number,
  direction: Position,
  offset: number,
) {
  const radial = new Vector3(...direction);
  if (radial.lengthSq() < 1e-8)
    throw Error("Choose a nonzero radial direction.");
  radial.normalize();
  return {
    position: new Vector3(...center)
      .addScaledVector(radial, radius + offset)
      .toArray(),
    up: radial.toArray(),
  };
}

function planetPlacement(
  spec: PlanetSurface,
  target: Entity,
  project: Project,
  rebind: boolean,
) {
  if (
    target.parentId ||
    target.attachment ||
    target.behavior?.type === "solid" ||
    target.behavior?.type === "move"
  )
    throw Error("The planet shell must be a stationary, non-solid scene root.");
  const geometry = target.geometry;
  const shell =
    geometry?.kind === "custom"
      ? geometry.parts?.find(
          (part) =>
            part.shape === "sphere" &&
            part.position.every((axis) => axis === 0) &&
            part.scale.every(
              (axis, i) =>
                Math.abs(axis * target.scale[i] - spec.radius) < 0.01,
            ),
        )
      : undefined;
  if (!shell)
    throw Error(
      "Make a centered sphere part whose scaled radius matches the planet controller.",
    );
  if (
    project.game?.controller &&
    (!rebind || project.game.controller.type !== "planet")
  )
    throw Error("This scene already owns a different player controller.");
  if (project.game?.physics)
    throw Error(
      "The radial controller requires a scene without rigid-body physics.",
    );

  const commands: ModelCommand[] = [];
  const anchored = new Set<string>();
  for (const { entityId, direction, offset = 0 } of spec.anchors ?? []) {
    const entity = project.entities.find(({ id }) => id === entityId);
    if (
      !entity ||
      entity.stage !== "ready" ||
      entity.parentId ||
      entity.attachment ||
      entity.id === target.id ||
      anchored.has(entity.id)
    )
      throw Error("Each planet anchor needs a different ready root prop.");
    anchored.add(entity.id);
    const { position, up } = radialPose(
      target.position,
      spec.radius,
      direction,
      offset,
    );
    const tilt = new Quaternion().setFromUnitVectors(
      new Vector3(0, 1, 0),
      new Vector3(...up),
    );
    const { x, y, z } = new Euler().setFromQuaternion(tilt);
    commands.push({
      type: "set_transform",
      id: entityId,
      position,
      rotation: [x, y, z],
    });
  }
  if (spec.nightLampId) {
    const light = project.interactionPrefabs?.find(
      ({ spec: entry }) => entry.id === spec.nightLampId,
    )?.spec;
    if (
      light?.kind !== "lamp" ||
      !anchored.has(light.targetId) ||
      !anchored.has(light.triggerId)
    )
      throw Error(
        "Anchor a previously bound lamp and its switch before composing night lighting.",
      );
    commands.push({
      type: "set_environment",
      sky: "#13182f",
      artDirection: {
        lighting: {
          keyColor: "#99b2fa",
          keyIntensity: 0.45,
          ambient: 0.45,
          horizon: "#292447",
        },
      },
    });
  }
  return commands;
}

export function compileMotionPrefab(
  spec: MotionPrefab,
  target: Entity,
  project: Project,
  prefix: string,
  rebind: boolean,
): MotionCompilation {
  if (spec.kind === "planet-surface")
    return {
      commands: planetPlacement(spec, target, project, rebind),
      rules: [],
      controller: {
        type: "planet",
        center: target.position,
        radius: spec.radius,
      },
      instructions: "Walk around the planet with the movement controls.",
    };

  if (
    project.game?.rules.some(({ actions }) =>
      actions.some(
        (action) =>
          "entityId" in action &&
          action.entityId === target.id &&
          (action.type === "set_position" ||
            action.type === "move_path" ||
            action.type === "steer_entity" ||
            action.type === "stop_motion" ||
            action.type === "animate_transform" ||
            action.type === "set_animation"),
      ),
    )
  )
    throw Error("The prefab's target already has separate motion rules.");
  const home = routeOrigin(target, spec.destination);
  if (spec.kind === "character-route") {
    const interaction = characterClips(spec, target);
    return {
      commands: [],
      rules: routeControls(spec, home, prefix, interaction.durationSeconds),
      instructions:
        "Use up and down to send the character along its route. Click the interaction target while the character is stopped.",
    };
  }
  const geometry = target.geometry;
  const asset =
    geometry?.kind === "asset"
      ? requirePlaybackAsset(geometry.assetId)
      : undefined;
  if (
    !asset?.runtimeProfile?.nodes?.some(({ id }) => id === spec.seatNodeId) ||
    asset.runtimeProfile.defaultClip !== undefined ||
    (geometry?.kind === "asset" && geometry.animationClip !== undefined) ||
    !asset.tags.some((tag) => tag === "platform" || tag === "bridge")
  )
    throw Error(
      "The shuttle needs a walkable catalog model with an admitted seat attachment node.",
    );
  const seat = project.entities.find(({ id }) => id === spec.seatId);
  if (
    !seat ||
    seat.stage !== "ready" ||
    !seat.geometry ||
    seat.geometry.kind === "decal" ||
    seat.id === target.id ||
    seat.parentId ||
    (seat.attachment && seat.attachment.parentEntityId !== target.id)
  )
    throw Error("The shuttle needs a ready, independent seat prop.");
  if (project.game?.controller || project.game?.physics)
    throw Error("The shuttle uses the standard flat player controller.");
  if (Math.abs(home[1] - spec.destination[1]) > 0.01)
    throw Error("Set both shuttle docks at the same elevation.");

  return {
    commands: [
      {
        type: "set_transform",
        id: seat.id,
        position: spec.seatPosition,
        attachment: { parentEntityId: target.id, nodeId: spec.seatNodeId },
      },
    ],
    rules: routeControls(spec, home, prefix),
    instructions:
      "Use right to send the shuttle to the other dock and left to bring it back.",
  };
}
