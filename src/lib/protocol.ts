import {
  authoredInteractionPrefabSchema,
  bindInteractionPrefabSchema,
  interactionPrefabEntityIds,
  MAX_INTERACTION_PREFABS,
  recordInteractionPrefabCommandSchema,
  withoutInteractionPrefabRules,
} from "./interaction-prefabs";
import { z } from "zod";
import { entityLightSchema, MAX_ENTITY_LIGHTS } from "./entity-light";
import { gameCampaignManifestSchema } from "./game-campaign";
import {
  campaignPlanSchema,
  toCampaignManifest,
} from "./campaign-authoring-plan";
import {
  applyArtDirectionPatch,
  artDirectionPatchSchema,
  artDirectionSchema,
  materialRoleSchema,
} from "./art-direction";
import { authoringPlaytestInputSchema } from "./authoring-playtest-input";
import {
  authoringContractSchema,
  withoutStaleAuthoringProgress,
} from "./authoring-contract";
import { gameVerificationPlanSchema } from "./game-verification-plan";
import {
  buildGridLayout,
  buildGridLayoutCommandSchema,
  normalizeGridLayoutMerges,
} from "./grid-layout";
import { resolveGridSpawn, setGridSpawnCommandSchema } from "./grid-spawn";
import {
  LevelLayoutError,
  applyBuildLevelLayout,
  buildLevelLayoutCommandSchema,
  levelLayoutSpecSchema,
  levelRootGroupId,
  reviseLevelLayout,
  reviseLevelZoneCommandSchema,
} from "./level-layout";
import {
  namedSurfaceAssignmentSchema,
  surfaceAssignmentSchema,
  surfaceSlotAssignmentSchema,
  surfaceSlotIdSchema,
} from "./surface-materials";
import {
  setSurfaceDecalCommandSchema,
  surfaceDecalGeometrySchema,
  surfaceDecalRotation,
  keepAttachedSurfaceDecals,
} from "./surface-decals";
import { MAX_BROWSER_MODEL_MATERIAL_SLOTS } from "./browser-modeling-materials";
import {
  editGameModule,
  GameModuleEditError,
  gameModuleEditSchema,
  gameProgramSchema,
  collectGameProgramEntityIds,
  GAME_PROGRAM_LIMITS,
  validateGameProgramReferences,
} from "./game-program";
import { validateGameRigidBodyEntities } from "./game-rigid-body-schema";
import { modelingJobSchema } from "./modeling";
import { generatedModelMetadataSchema } from "./generated-models";
import {
  authoredBrowserModelRecipeSchema,
  browserModelNodeSchema,
  browserModelRecipeSchema,
  pruneUnusedModelRecipeNodes,
  recoverBrowserModelRecipeOutput,
  patchBrowserModelRecipe,
  browserModelRecipePatchFieldsSchema,
} from "./browser-modeling";
import { browserProceduralSourceSchema } from "./browser-procedural";
import {
  detailGeneratorProvenanceSchema,
  detailGeometrySchema,
  sha256HexSchema,
} from "./detail-generators/schema";
import { DETAIL_GENERATORS_MODEL_FACING } from "./detail-generators/flags";
import {
  CATALOG_ASSET_ID_PATTERN,
  MAX_CATALOG_ASSET_ID_LENGTH,
  isAssetId,
  requirePlaybackAsset,
} from "./asset-playback-catalog";
import type { AssetRequestPolicy } from "./asset-catalog";
import {
  canTransformCatalogPart,
  catalogPartEditFieldsSchema,
  catalogPartEditsSchema,
  catalogPartHasTransform,
  catalogPartIdSchema,
} from "./catalog-part-edits";
import {
  CATALOG_CLIP_ID_PATTERN,
  CATALOG_NODE_ID_PATTERN,
} from "./catalog-runtime-profile.mjs";
import {
  assetRequestPolicySchema,
  normalizeGeneratedGeometryAssetPolicy,
} from "./asset-policy";
import {
  computeAnchorAlignedLocalPosition,
  computeKeepWorldLocalTRS,
  MAX_SCENE_ENTITIES,
  MAX_SCENE_GROUPS,
  resolveSceneTransforms,
  type ResolvedScene,
} from "./scene-transform";
import { rampSupportSurface } from "./walkable-ramp";
import { SceneApplicationError } from "./scene-application-error";
import {
  authoredParametricAssemblySchema,
  parametricAssemblyIdSchema,
  parametricAssemblyRevisionSchema,
} from "./parametric-assembly-templates";
function mutableVector(
  value: readonly [number, number, number],
): [number, number, number] {
  return [value[0], value[1], value[2]];
}
export const vector = z.tuple([
  z.number().finite().min(-100).max(100),
  z.number().finite().min(-100).max(100),
  z.number().finite().min(-100).max(100),
]);
// Entity and group translations use parent-local coordinates, or world
// coordinates when they have no parent. Keep their finite range aligned with
// game-program paths while local geometry, scale, and rotation stay bounded
// by `vector`. At 1,000,000m, float32 render paths have roughly 6cm steps;
// renderer-local origins and culling are handled separately from this schema.
export const MAX_SCENE_POSITION = GAME_PROGRAM_LIMITS.maxNumericValue;
export const scenePosition = z.tuple([
  z.number().finite().min(-MAX_SCENE_POSITION).max(MAX_SCENE_POSITION),
  z.number().finite().min(-MAX_SCENE_POSITION).max(MAX_SCENE_POSITION),
  z.number().finite().min(-MAX_SCENE_POSITION).max(MAX_SCENE_POSITION),
]);
export const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const entityLabelSchema = z.string().max(100);
const nonBlankEntityLabelSchema = entityLabelSchema.regex(
  /\S/,
  "Entity labels cannot be blank.",
);
const partSurfaceFactor = z.number().finite().min(0).max(1).optional();
const partTransformSchema = z.object({
  position: vector,
  scale: vector,
  rotation: vector.optional(),
  color,
  roughness: partSurfaceFactor,
  metalness: partSurfaceFactor,
});
const latheProfilePoint = z.tuple([
  z.number().finite().min(0).max(100),
  z.number().finite().min(-100).max(100),
]);
const segmentPartSchema = z
  .object({
    shape: z.literal("segment"),
    from: vector,
    to: vector,
    radius: z.number().finite().min(0.001).max(10),
    color,
    roughness: partSurfaceFactor,
    metalness: partSurfaceFactor,
  })
  .strict()
  .superRefine((part, context) => {
    if (
      Math.hypot(
        part.to[0] - part.from[0],
        part.to[1] - part.from[1],
        part.to[2] - part.from[2],
      ) < 0.001
    )
      context.addIssue({
        code: "custom",
        path: ["to"],
        message: "Segment endpoints must be at least 0.001 apart.",
      });
  });
const nonLathePartSchema = z.discriminatedUnion("shape", [
  partTransformSchema.extend({ shape: z.literal("box") }).strict(),
  partTransformSchema.extend({ shape: z.literal("sphere") }).strict(),
  partTransformSchema.extend({ shape: z.literal("cone") }).strict(),
  partTransformSchema.extend({ shape: z.literal("cylinder") }).strict(),
  partTransformSchema.extend({ shape: z.literal("torus") }).strict(),
]);
export const partSchema = z.discriminatedUnion("shape", [
  ...nonLathePartSchema.options,
  segmentPartSchema,
  partTransformSchema.extend({
    shape: z.literal("lathe"),
    profile: z.array(latheProfilePoint).min(2).max(32),
  }),
]);
const geometryDetail = z.enum(["coarse", "refined"]).default("refined");
const proceduralGeometryKind = z.enum([
  "tree",
  "mushroom",
  "platform",
  "arch",
  "crystal",
  "pond",
  "flower",
  "rock",
  "custom",
]);
export const proceduralGeometrySchema = z.object({
  kind: proceduralGeometryKind,
  parts: z.array(partSchema).max(32).optional(),
  detail: geometryDetail,
  tint: color.optional(),
});
const rampGeometrySchema = z
  .strictObject({
    kind: z.literal("ramp"),
    detail: geometryDetail,
    tint: color.optional(),
  })
  .describe(
    "Walkable wedge with entity scale [width, rise, length]. Position is the center of its base. The slope rises toward local +Z, from y = 0 at z = -0.5 to y = 1 at z = 0.5 before scaling.",
  );
export const assetGeometrySchema = z.object({
  kind: z.literal("asset"),
  animationClip: z.string().regex(CATALOG_CLIP_ID_PATTERN).optional(),
  partEdits: catalogPartEditsSchema.optional(),
  assetId: z
    .string()
    .max(MAX_CATALOG_ASSET_ID_LENGTH)
    .regex(CATALOG_ASSET_ID_PATTERN)
    .refine(isAssetId, "Unknown catalog asset ID."),
  detail: geometryDetail,
  tint: color.optional(),
});
const browserProceduralAuthoringSchema = z
  .object({
    source: browserProceduralSourceSchema,
    sourceHash: sha256HexSchema,
  })
  .strict();
/** Where a stored recipe came from: procedural source or a detail generator. */
const browserAuthoringMetadataSchema = z.union([
  browserProceduralAuthoringSchema,
  detailGeneratorProvenanceSchema,
]);
export type BrowserAuthoringMetadata = z.infer<
  typeof browserAuthoringMetadataSchema
>;

export const browserProceduralModelingJobSchema = z
  .object({
    backend: z.literal("browser-procedural"),
    source: browserProceduralSourceSchema,
  })
  .strict();

const browserModelingInputJobSchema = z
  .object({
    backend: z.literal("browser-manifold"),
    recipe: authoredBrowserModelRecipeSchema,
  })
  .strict();
export const browserModelingJobSchema = z
  .object({
    backend: z.literal("browser-manifold"),
    recipe: browserModelRecipeSchema,
    authoring: browserAuthoringMetadataSchema.optional(),
  })
  .strict();
const generatedModelingJobSchema = z.union([
  modelingJobSchema,
  browserModelingJobSchema,
]);
export type BrowserModelingJob = z.infer<typeof browserModelingJobSchema>;
export type BrowserProceduralModelingJob = z.infer<
  typeof browserProceduralModelingJobSchema
>;
export const generatedGeometrySchema = z
  .object({
    kind: z.literal("generated"),
    collision: z.enum(["none", "platform"]).default("none"),
    job: generatedModelingJobSchema,
    model: generatedModelMetadataSchema.optional(),
    detail: geometryDetail,
    tint: color.optional(),
  })
  .strict()
  .superRefine((geometry, context) => {
    if (!geometry.model) return;
    const expectedSource =
      "backend" in geometry.job ? "browser-manifold" : "local-blender";
    if (geometry.model.source !== expectedSource)
      context.addIssue({
        code: "custom",
        path: ["model", "source"],
        message: `Generated model metadata must use ${expectedSource} for this job.`,
      });
  });
export type GeneratedGeometryRecipe = z.infer<typeof generatedGeometrySchema>;
export const geometrySchema = z.union([
  proceduralGeometrySchema,
  rampGeometrySchema,
  assetGeometrySchema,
  generatedGeometrySchema,
  surfaceDecalGeometrySchema,
]);
export type AssetGeometryRecipe = z.infer<typeof assetGeometrySchema>;
export type ProceduralGeometryRecipe = z.infer<typeof proceduralGeometrySchema>;
export type GeometryRecipe = z.infer<typeof geometrySchema>;
export function geometryMaterialSlotIds(geometry: GeometryRecipe | undefined) {
  return new Set(
    geometry?.kind === "generated" && "backend" in geometry.job
      ? geometry.job.recipe.nodes.flatMap((node) =>
          node.kind === "material" ? [node.id] : [],
        )
      : [],
  );
}
export { assetRequestPolicySchema } from "./asset-policy";
export const entityAssetPolicy = assetRequestPolicySchema;
export type EntityAssetPolicy = AssetRequestPolicy;
export const behaviorSchema = z.object({
  type: z.enum([
    "static",
    "collect",
    "move",
    "portal",
    "bloom",
    "bounce",
    "solid",
  ]),
  speed: z.number().min(0).max(5).optional(),
  amplitude: z.number().min(0).max(8).optional(),
  axis: z.enum(["x", "y", "z"]).optional(),
});
export const MAX_SCENE_ANCHORS = 16;
const sceneAnchorNameSchema = z.string().regex(/^[\w-]{1,48}$/);
export const sceneAnchorSchema = z.strictObject({
  name: sceneAnchorNameSchema,
  position: vector,
});
const sceneAnchorsSchema = z
  .array(sceneAnchorSchema)
  .max(MAX_SCENE_ANCHORS)
  .superRefine((anchors, context) => {
    const names = new Set<string>();
    for (const [index, { name }] of anchors.entries()) {
      if (names.has(name))
        context.addIssue({
          code: "custom",
          path: [index, "name"],
          message: `Duplicate anchor name: ${name}.`,
        });
      names.add(name);
    }
  });
const sceneNodeIdSchema = z.string().regex(/^[\w-]{1,80}$/);
const sceneParentIdSchema = sceneNodeIdSchema.nullable();
const catalogAttachmentSchema = z.strictObject({
  parentEntityId: sceneNodeIdSchema,
  nodeId: z.string().regex(CATALOG_NODE_ID_PATTERN),
});
export const entitySchema = z.object({
  id: sceneNodeIdSchema,
  label: entityLabelSchema,
  position: scenePosition,
  scale: vector.default([1, 1, 1]),
  rotation: vector.optional(),
  parentId: sceneParentIdSchema.optional(),
  color: color.default("#6ead60"),
  materialRole: materialRoleSchema.optional(),
  light: entityLightSchema.optional(),
  surface: namedSurfaceAssignmentSchema.optional(),
  surfaceSlots: z
    .array(surfaceSlotAssignmentSchema)
    .min(1)
    .max(MAX_BROWSER_MODEL_MATERIAL_SLOTS)
    .optional(),
  geometry: geometrySchema.optional(),
  geometrySourceId: sceneNodeIdSchema.optional(),
  attachment: catalogAttachmentSchema.optional(),
  behavior: behaviorSchema.optional(),
  assetPolicy: assetRequestPolicySchema.optional(),
  anchors: sceneAnchorsSchema.optional(),
  stage: z.enum(["seed", "coarse", "ready"]).default("seed"),
});
export type Entity = z.infer<typeof entitySchema>;

function canDuplicateEntity(entity: Entity): boolean {
  return entity.stage === "ready" && entity.geometry?.detail !== "coarse";
}

export const groupSchema = z.object({
  id: z.string().regex(/^[\w-]{1,80}$/),
  label: z.string().max(100),
  position: scenePosition,
  rotation: vector.optional(),
  scale: vector.default([1, 1, 1]).superRefine((scale, context) => {
    if (scale.some((component) => component <= 0))
      context.addIssue({
        code: "custom",
        message: "Group scale must be positive and finite.",
      });
  }),
  parentId: z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .nullable()
    .optional(),
  anchors: sceneAnchorsSchema.optional(),
  assembly: authoredParametricAssemblySchema.optional(),
});
export type Group = z.infer<typeof groupSchema>;
const worldSceneFields = {
  entities: z.array(entitySchema).max(MAX_SCENE_ENTITIES),
  groups: z.array(groupSchema).max(MAX_SCENE_GROUPS).optional(),
  levelLayouts: z.array(levelLayoutSpecSchema).max(MAX_SCENE_GROUPS).optional(),
  interactionPrefabs: z
    .array(authoredInteractionPrefabSchema)
    .max(MAX_INTERACTION_PREFABS)
    .optional(),
  environment: z.object({
    sky: color,
    ground: color,
    water: color,
    artDirection: artDirectionSchema.optional(),
  }),
  game: gameProgramSchema.optional(),
};
const worldSceneSchema = z.object(worldSceneFields);
type WorldScene = z.infer<typeof worldSceneSchema>;

function restoreLinkedGeometry<T extends WorldScene>(project: T): T {
  if (
    !project.entities.some(
      (entity) =>
        entity.geometrySourceId !== undefined && !("geometry" in entity),
    )
  )
    return project;
  const entitiesById = new Map(project.entities.map((e) => [e.id, e]));
  return {
    ...project,
    entities: project.entities.map((entity) => {
      if (entity.geometrySourceId === undefined || "geometry" in entity)
        return entity;
      const source = entitiesById.get(entity.geometrySourceId);
      if (
        source?.geometry !== undefined &&
        source.geometrySourceId === undefined &&
        canDuplicateEntity(source)
      )
        return { ...entity, geometry: source.geometry };
      return entity;
    }),
  };
}

function entityCatalogHasClip(
  entity: Entity | undefined,
  clipId: string,
): boolean {
  const geometry = entity?.geometry;
  return (
    geometry?.kind === "asset" &&
    isAssetId(geometry.assetId) &&
    requirePlaybackAsset(geometry.assetId).runtimeProfile?.clips.some(
      ({ id }) => id === clipId,
    ) === true
  );
}

function validateWorldScene(project: WorldScene, context: z.RefinementCtx) {
  if (project.entities.filter(({ light }) => light).length > MAX_ENTITY_LIGHTS)
    context.addIssue({
      code: "custom",
      path: ["entities"],
      message: `A world supports at most ${MAX_ENTITY_LIGHTS} local lights.`,
    });
  if (project.levelLayouts?.length) {
    const groupIds = new Set(project.groups?.map(({ id }) => id));
    const seenLayouts = new Set<string>();
    project.levelLayouts.forEach(({ id }, index) => {
      if (seenLayouts.has(id) || !groupIds.has(levelRootGroupId(id)))
        context.addIssue({
          code: "custom",
          path: ["levelLayouts", index, "id"],
          message: "Each saved level needs its own existing root group.",
        });
      seenLayouts.add(id);
    });
  }
  let scene: ResolvedScene;
  try {
    scene = resolveSceneTransforms({
      groups: project.groups,
      entities: project.entities,
    });
  } catch (error) {
    context.addIssue({
      code: "custom",
      path: ["groups"],
      message:
        error instanceof Error ? error.message : "Invalid scene hierarchy.",
    });
    return;
  }
  const entitiesById = new Map(project.entities.map((e) => [e.id, e]));
  for (const [ruleIndex, rule] of (project.game?.rules ?? []).entries()) {
    for (const [actionIndex, action] of rule.actions.entries()) {
      if (
        action.type === "set_light" &&
        !entitiesById.get(action.entityId)?.light
      )
        context.addIssue({
          code: "custom",
          path: ["game", "rules", ruleIndex, "actions", actionIndex],
          message: "Light actions need an object with an authored local light.",
        });
      if (
        action.type === "set_animation" &&
        !entityCatalogHasClip(entitiesById.get(action.entityId), action.clipId)
      )
        context.addIssue({
          code: "custom",
          path: ["game", "rules", ruleIndex, "actions", actionIndex],
          message:
            "Animation actions need a clip admitted for their catalog model.",
        });
    }
  }
  for (const [index, entity] of project.entities.entries()) {
    if (
      entity.geometry?.kind === "asset" &&
      entity.geometry.animationClip !== undefined &&
      !entityCatalogHasClip(entity, entity.geometry.animationClip)
    )
      context.addIssue({
        code: "custom",
        path: ["entities", index, "geometry", "animationClip"],
        message: "Choose a clip admitted for this catalog model.",
      });
    const recipe = entity.geometry;
    if (
      recipe?.kind === "asset" &&
      recipe.partEdits &&
      isAssetId(recipe.assetId)
    ) {
      const asset = requirePlaybackAsset(recipe.assetId);
      const parts = asset.runtimeProfile?.parts;
      if (
        recipe.partEdits.some(
          ({ partId }) => !parts?.some(({ id }) => id === partId),
        )
      )
        context.addIssue({
          code: "custom",
          path: ["entities", index, "geometry", "partEdits"],
          message: "Choose source mesh parts admitted for this catalog model.",
        });
      if (
        recipe.partEdits.some(catalogPartHasTransform) &&
        !canTransformCatalogPart(entity, project.game)
      )
        context.addIssue({
          code: "custom",
          path: ["entities", index, "geometry", "partEdits"],
          message:
            "This object's gameplay uses its source collision bounds. Part tint is available.",
        });
    }
    if (
      entity.geometry?.kind === "ramp" &&
      !rampSupportSurface(scene.entities.get(entity.id)!.worldMatrix)
    )
      context.addIssue({
        code: "custom",
        path: ["entities", index, "geometry"],
        message:
          "A ramp must have nonzero dimensions and an upward-facing slope.",
      });
    if (entity.geometrySourceId !== undefined) {
      const source = entitiesById.get(entity.geometrySourceId);
      if (
        !source ||
        source.geometrySourceId !== undefined ||
        !canDuplicateEntity(source) ||
        !canDuplicateEntity(entity)
      )
        context.addIssue({
          code: "custom",
          path: ["entities", index, "geometrySourceId"],
          message: "Linked objects require an independent, ready source.",
        });
      // Zod has normalized both recipes to the same field order. An opaque
      // browser operation leaves both recipes absent in the server shadow.
      else if (
        entity.color !== source.color ||
        (entity.geometry !== source.geometry &&
          JSON.stringify(entity.geometry) !== JSON.stringify(source.geometry))
      )
        context.addIssue({
          code: "custom",
          path: ["entities", index, "geometry"],
          message: "Linked geometry and color must match their source.",
        });
      if (
        entity.assetPolicy === "new-only" &&
        entity.geometry?.kind === "asset"
      )
        context.addIssue({
          code: "custom",
          path: ["entities", index, "geometry"],
          message: "A new-only object cannot use a catalog asset.",
        });
    }
    if (entity.surface && entity.geometry?.kind === "asset")
      context.addIssue({
        code: "custom",
        path: ["entities", index, "surface"],
        message: "Surface materials require original geometry.",
      });
    if (
      entity.surface?.atlas &&
      (entity.geometry?.kind !== "decal" || entity.surface.projection !== "xy")
    )
      context.addIssue({
        code: "custom",
        path: ["entities", index, "surface", "atlas"],
        message: "An object-wide atlas region is only supported on a decal.",
      });
    if (
      entity.geometry?.kind === "decal" &&
      (entity.geometrySourceId !== undefined ||
        entity.behavior !== undefined ||
        entity.stage !== "ready")
    )
      context.addIssue({
        code: "custom",
        path: ["entities", index, "geometry"],
        message: "A decal must be a ready, independent visual object.",
      });
    if (entity.surfaceSlots) {
      const slots = geometryMaterialSlotIds(entity.geometry);
      const assigned = new Set<string>();
      for (const [assignment, { slot }] of entity.surfaceSlots.entries()) {
        if (!slots.has(slot) || assigned.has(slot))
          context.addIssue({
            code: "custom",
            path: ["entities", index, "surfaceSlots", assignment, "slot"],
            message: "Assign each surface to one existing material node.",
          });
        assigned.add(slot);
      }
    }
  }
  if (project.interactionPrefabs?.length) {
    const ids = new Set<string>();
    const targets = new Set<string>();
    const ready = new Set(
      project.entities
        .filter(
          ({ stage, geometry }) =>
            stage === "ready" && geometry?.kind !== "decal",
        )
        .map(({ id }) => id),
    );
    for (const [index, { spec }] of project.interactionPrefabs.entries()) {
      if (
        !project.game ||
        ids.has(spec.id) ||
        targets.has(spec.targetId) ||
        !interactionPrefabEntityIds(spec).every((id) => ready.has(id))
      )
        context.addIssue({
          code: "custom",
          path: ["interactionPrefabs", index],
          message:
            "An interaction needs a unique binding and ready objects in a game.",
        });
      ids.add(spec.id);
      targets.add(spec.targetId);
    }
  }
  if (!project.game) return;
  try {
    validateGameProgramReferences(
      project.game,
      project.entities
        .filter(
          (entity) =>
            entity.stage === "ready" && entity.geometry?.kind !== "decal",
        )
        .map((entity) => entity.id),
    );
    if (project.game.physics)
      validateGameRigidBodyEntities(project.game.physics, project.entities);
  } catch (error) {
    context.addIssue({
      code: "custom",
      path: ["game"],
      message:
        error instanceof Error ? error.message : "Invalid game references.",
    });
  }
}

const campaignNodeRefSchema = z.strictObject({
  levelId: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/),
  entityId: sceneNodeIdSchema,
});
const campaignDataSchema = z.strictObject({
  manifest: gameCampaignManifestSchema,
  plan: campaignPlanSchema.optional(),
  status: z.enum(["building", "partial", "verified"]).optional(),
  entryVerification: gameVerificationPlanSchema.optional(),
  levels: z
    .array(
      z.strictObject({
        id: campaignNodeRefSchema.shape.levelId,
        revision: z.number().int().nonnegative(),
        verification: gameVerificationPlanSchema.optional(),
        scene: worldSceneSchema
          .extend({ game: gameProgramSchema })
          .overwrite(restoreLinkedGeometry)
          .superRefine(validateWorldScene),
      }),
    )
    .max(5),
  sharedModels: z
    .array(
      z.strictObject({
        id: sceneNodeIdSchema,
        source: campaignNodeRefSchema,
        instances: z.array(campaignNodeRefSchema).min(1).max(32),
      }),
    )
    .max(16)
    .optional(),
});

export const projectSchema = z
  .object({
    version: z.literal(1),
    id: z.string().max(80),
    title: z.string().max(100),
    seed: z.number().int(),
    revision: z.number().int().min(0),
    ...worldSceneFields,
    campaign: campaignDataSchema.optional(),
    authoring: authoringContractSchema.optional(),
    messages: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          text: z.string().max(5000),
          entityId: z.string().optional(),
        }),
      )
      .max(500),
  })
  .overwrite(restoreLinkedGeometry)
  .overwrite(withoutStaleAuthoringProgress)
  .superRefine(validateWorldScene)
  .superRefine((project, context) => {
    const campaign = project.campaign;
    if (!campaign) return;
    const { manifest, levels, sharedModels } = campaign;
    if (campaign.plan) {
      try {
        if (
          JSON.stringify(toCampaignManifest(campaign.plan)) !==
          JSON.stringify(manifest)
        )
          throw Error("Campaign route differs from its plan.");
      } catch {
        context.addIssue({
          code: "custom",
          path: ["campaign", "plan"],
          message: "The campaign plan must match its saved route.",
        });
      }
    }

    const declared = new Set(manifest.levels.map(({ id }) => id));
    const stageEntities = new Map<string, Entity[]>([
      [manifest.startLevelId, project.entities],
    ]);
    for (const [index, level] of levels.entries()) {
      if (stageEntities.has(level.id) || !declared.has(level.id)) {
        context.addIssue({
          code: "custom",
          path: ["campaign", "levels", index, "id"],
          message: "Each saved level needs a distinct declared level ID.",
        });
      } else {
        stageEntities.set(level.id, level.scene.entities);
      }
    }
    const sourceIds = new Set<string>();
    const instanceIds = new Set<string>();
    const modelIds = new Set<string>();
    const nodeKey = ({
      levelId,
      entityId,
    }: z.infer<typeof campaignNodeRefSchema>) => `${levelId}/${entityId}`;
    const findEntity = ({
      levelId,
      entityId,
    }: z.infer<typeof campaignNodeRefSchema>) =>
      stageEntities.get(levelId)?.find(({ id }) => id === entityId);
    for (const [index, model] of (sharedModels ?? []).entries()) {
      const source = findEntity(model.source);
      if (
        modelIds.has(model.id) ||
        source?.stage !== "ready" ||
        source.geometrySourceId ||
        !source.geometry
      ) {
        context.addIssue({
          code: "custom",
          path: ["campaign", "sharedModels", index],
          message:
            "A shared model needs a unique ID and a ready independent source.",
        });
      }
      modelIds.add(model.id);
      sourceIds.add(nodeKey(model.source));
      for (const reference of model.instances) {
        const key = nodeKey(reference);
        const instance = findEntity(reference);
        if (
          instanceIds.has(key) ||
          instance?.stage !== "ready" ||
          instance.geometrySourceId ||
          (source?.geometry?.kind === "asset" &&
            instance.assetPolicy === "new-only")
        )
          context.addIssue({
            code: "custom",
            path: ["campaign", "sharedModels", index, "instances"],
            message:
              "A shared model instance needs one ready destination with a compatible asset policy.",
          });
        instanceIds.add(key);
      }
    }
    if ([...sourceIds].some((id) => instanceIds.has(id)))
      context.addIssue({
        code: "custom",
        path: ["campaign", "sharedModels"],
        message: "A shared model source cannot also be an instance.",
      });
  });
export type Project = z.infer<typeof projectSchema>;

/** Omit repeated geometry for transport. Project parsing restores these copies. */
export function compactSceneGeometry(project: Project): Project {
  if (!project.entities.some((entity) => entity.geometrySourceId !== undefined))
    return project;
  return {
    ...project,
    entities: project.entities.map((entity) => {
      if (entity.geometrySourceId === undefined) return entity;
      const { geometry: _geometry, ...compact } = entity;
      return compact;
    }),
  };
}

const setGameCommandSchema = z.object({
  type: z.literal("set_game"),
  game: gameProgramSchema.nullable(),
});
const patchGameModuleCommandSchema = z.strictObject({
  type: z.literal("patch_game_module"),
  ...gameModuleEditSchema.shape,
});
const setLightCommandSchema = z.strictObject({
  type: z.literal("set_light"),
  id: z.string().regex(/^[\w-]{1,80}$/),
  light: entityLightSchema.nullable(),
});
const setCatalogPartCommandSchema = z.strictObject({
  type: z.literal("set_catalog_part"),
  id: sceneNodeIdSchema,
  partId: catalogPartIdSchema,
  edit: catalogPartEditFieldsSchema.nullable(),
});
const setMaterialCommandSchema = z
  .object({
    type: z.literal("set_material"),
    id: z.string(),
    color: color.optional(),
    materialRole: materialRoleSchema.nullish(),
    assetPolicy: assetRequestPolicySchema.optional(),
  })
  .refine(
    ({ color, materialRole }) =>
      color !== undefined || materialRole !== undefined,
    "Provide a material color or palette role.",
  );
const setWholeSurfaceCommandSchema = z.strictObject({
  type: z.literal("set_surface"),
  id: z.string().regex(/^[\w-]{1,80}$/),
  surface: surfaceAssignmentSchema.nullable(),
});
const setSurfaceCommandSchema = setWholeSurfaceCommandSchema
  .extend({
    slot: surfaceSlotIdSchema.optional(),
    surface: namedSurfaceAssignmentSchema.nullable(),
  })
  .refine(({ slot, surface }) => slot !== undefined || !surface?.atlas, {
    path: ["slot"],
    message: "An atlas region needs an existing material node.",
  });
const setLabelCommandSchema = z
  .object({
    type: z.literal("set_label"),
    id: z.string().regex(/^[\w-]{1,80}$/),
    label: nonBlankEntityLabelSchema,
  })
  .strict();
const setTransformCommandSchema = z.object({
  type: z.literal("set_transform"),
  attachment: catalogAttachmentSchema.nullable().optional(),
  id: z.string(),
  position: scenePosition.optional(),
  rotation: vector.optional(),
  scale: vector.optional(),
  assetPolicy: assetRequestPolicySchema.optional(),
});
const duplicateEntityCommandSchema = z.strictObject({
  type: z.literal("duplicate_entity"),
  sourceId: sceneNodeIdSchema,
  id: sceneNodeIdSchema,
  label: nonBlankEntityLabelSchema,
  position: scenePosition,
  linked: z.boolean(),
  rotation: vector.optional(),
  scale: vector.optional(),
  parentId: sceneParentIdSchema.optional(),
});
const makeInstanceUniqueCommandSchema = z.strictObject({
  type: z.literal("make_instance_unique"),
  id: sceneNodeIdSchema,
});
const createGroupCommandSchema = z.object({
  type: z.literal("create_group"),
  group: groupSchema.omit({ assembly: true }),
});
const recordParametricAssemblyCommandSchema = z.strictObject({
  type: z.literal("record_parametric_assembly"),
  id: parametricAssemblyIdSchema,
  expectedRevision: parametricAssemblyRevisionSchema.nullable(),
  assembly: authoredParametricAssemblySchema,
});
const removeGroupCommandSchema = z.object({
  type: z.literal("remove_group"),
  id: z.string(),
});
const setGroupTransformCommandSchema = z.object({
  type: z.literal("set_group_transform"),
  id: z.string(),
  position: scenePosition.optional(),
  rotation: vector.optional(),
  scale: vector.optional(),
});
const setParentCommandSchema = z.object({
  type: z.literal("set_parent"),
  id: z.string(),
  parentId: z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .nullable(),
  keepWorldTransform: z.boolean(),
});
const sceneAnchorReferenceSchema = z.strictObject({
  id: sceneNodeIdSchema,
  name: sceneAnchorNameSchema,
});
const setAnchorCommandSchema = z.strictObject({
  type: z.literal("set_anchor"),
  id: sceneNodeIdSchema,
  anchor: sceneAnchorSchema,
});
const removeAnchorCommandSchema = z.strictObject({
  type: z.literal("remove_anchor"),
  ...sceneAnchorReferenceSchema.shape,
});
const alignAnchorsCommandSchema = z.strictObject({
  type: z.literal("align_anchors"),
  source: sceneAnchorReferenceSchema,
  target: sceneAnchorReferenceSchema,
});
const setBehaviorCommandSchema = z.object({
  type: z.literal("set_behavior"),
  id: z.string(),
  behavior: behaviorSchema,
  assetPolicy: assetRequestPolicySchema.optional(),
});
const removeEntityCommandSchema = z.object({
  type: z.literal("remove_entity"),
  id: z.string(),
});
const setEnvironmentCommandSchema = z.object({
  type: z.literal("set_environment"),
  sky: color.optional(),
  ground: color.optional(),
  water: color.optional(),
  artDirection: artDirectionPatchSchema.nullish(),
});
const commitRevisionCommandSchema = z.object({
  type: z.literal("commit_revision"),
  message: z.string().max(1000),
  // Verification proposals are advisory. Invalid evidence must not discard an
  // otherwise valid scene. The browser tests accepted proposals after saving.
  playtest: authoringPlaytestInputSchema.optional().catch(undefined),
  verification: gameVerificationPlanSchema.optional().catch(undefined),
});
function reserveEntityCommandSchema<T extends z.ZodType>(entity: T) {
  return z.object({ type: z.literal("reserve_entity"), entity });
}
function setGeometryCommandSchema<T extends z.ZodType>(
  geometry: T,
  strict = false,
) {
  const schema = z.object({
    type: z.literal("set_geometry"),
    id: z.string(),
    geometry,
    assetPolicy: assetRequestPolicySchema.optional(),
  });
  return strict ? schema.strict() : schema;
}
export const commandSchema = z.discriminatedUnion("type", [
  setGameCommandSchema,
  patchGameModuleCommandSchema,
  setGridSpawnCommandSchema,
  buildGridLayoutCommandSchema(),
  buildLevelLayoutCommandSchema(),
  reviseLevelZoneCommandSchema(),
  reserveEntityCommandSchema(entitySchema),
  setGeometryCommandSchema(geometrySchema),
  setMaterialCommandSchema,
  setLightCommandSchema,
  setCatalogPartCommandSchema,
  setSurfaceCommandSchema,
  setSurfaceDecalCommandSchema,
  setLabelCommandSchema,
  setTransformCommandSchema,
  duplicateEntityCommandSchema,
  makeInstanceUniqueCommandSchema,
  createGroupCommandSchema,
  recordParametricAssemblyCommandSchema,
  recordInteractionPrefabCommandSchema,
  removeGroupCommandSchema,
  setGroupTransformCommandSchema,
  setParentCommandSchema,
  setAnchorCommandSchema,
  removeAnchorCommandSchema,
  alignAnchorsCommandSchema,
  setBehaviorCommandSchema,
  removeEntityCommandSchema,
  setEnvironmentCommandSchema,
  commitRevisionCommandSchema,
]);
export type Command = z.infer<typeof commandSchema>;

// Models author anchors explicitly so reservations and group creation retain
// their existing strict wire shapes.
const modelEntityBaseSchema = entitySchema
  .omit({
    geometry: true,
    geometrySourceId: true,
    surface: true,
    surfaceSlots: true,
    anchors: true,
  })
  .strict();
const modelCreateGroupCommandSchema = createGroupCommandSchema.extend({
  group: createGroupCommandSchema.shape.group.omit({ anchors: true }),
});
const modelSetTransformCommandSchema = setTransformCommandSchema.strict();
function modelGeometrySchema(
  localModeling: boolean,
  browserModeling: boolean,
  detailGenerators: boolean,
) {
  const generated =
    localModeling || browserModeling
      ? z
          .object({
            kind: z.literal("generated"),
            collision: z.enum(["none", "platform"]).default("none"),
            job:
              localModeling && browserModeling
                ? z.union([
                    modelingJobSchema,
                    browserProceduralModelingJobSchema,
                    browserModelingInputJobSchema,
                  ])
                : localModeling
                  ? modelingJobSchema
                  : z.union([
                      browserProceduralModelingJobSchema,
                      browserModelingInputJobSchema,
                    ]),
            detail: z.literal("refined"),
            tint: color.optional(),
          })
          .strict()
      : null;
  const originalAndCatalog = [
    proceduralGeometrySchema,
    rampGeometrySchema,
    assetGeometrySchema.omit({ partEdits: true }),
  ] as const;
  // Generator shorthand is expanded by the server into a browser recipe.
  if (generated && browserModeling && detailGenerators)
    return z.union([...originalAndCatalog, generated, detailGeometrySchema]);
  return generated
    ? z.union([...originalAndCatalog, generated])
    : z.union(originalAndCatalog);
}
// Built once per capability set: every streamed command is parsed with one.
const modelCommandSchemas = new Map<
  string,
  ReturnType<typeof buildModelCommandSchema>
>();
export function modelCommandSchemaForCapabilities(
  localModeling: boolean,
  browserModeling: boolean,
  surfaceSlotEditing = true,
  detailGenerators = DETAIL_GENERATORS_MODEL_FACING,
) {
  const key = `${localModeling}/${browserModeling}/${surfaceSlotEditing}/${detailGenerators}`;
  let schema = modelCommandSchemas.get(key);
  if (!schema) {
    schema = buildModelCommandSchema(
      localModeling,
      browserModeling,
      surfaceSlotEditing,
      detailGenerators,
    );
    modelCommandSchemas.set(key, schema);
  }
  return schema;
}
function buildModelCommandSchema(
  localModeling: boolean,
  browserModeling: boolean,
  surfaceSlotEditing: boolean,
  detailGenerators: boolean,
) {
  const geometry = modelGeometrySchema(
    localModeling,
    browserModeling,
    detailGenerators,
  );
  const reserveEntity = reserveEntityCommandSchema(modelEntityBaseSchema);
  const setGeometry = setGeometryCommandSchema(geometry, true);
  return z.discriminatedUnion("type", [
    setGameCommandSchema,
    patchGameModuleCommandSchema,
    setGridSpawnCommandSchema,
    buildGridLayoutCommandSchema(),
    buildLevelLayoutCommandSchema(),
    reviseLevelZoneCommandSchema(),
    reserveEntity,
    setGeometry,
    setMaterialCommandSchema,
    setLightCommandSchema,
    setCatalogPartCommandSchema,
    surfaceSlotEditing ? setSurfaceCommandSchema : setWholeSurfaceCommandSchema,
    setSurfaceDecalCommandSchema,
    setLabelCommandSchema,
    modelSetTransformCommandSchema,
    duplicateEntityCommandSchema,
    makeInstanceUniqueCommandSchema,
    modelCreateGroupCommandSchema,
    removeGroupCommandSchema,
    setGroupTransformCommandSchema,
    setParentCommandSchema,
    setAnchorCommandSchema,
    removeAnchorCommandSchema,
    alignAnchorsCommandSchema,
    setBehaviorCommandSchema,
    removeEntityCommandSchema,
    setEnvironmentCommandSchema,
    commitRevisionCommandSchema,
  ]);
}
const modelRecipePatchCommandSchema = z
  .object({
    type: z.literal("patch_model_recipe"),
    id: z.string().regex(/^[\w-]{1,80}$/),
    expectedRevision: z.number().int().min(0).max(2_147_483_647),
    ...browserModelRecipePatchFieldsSchema.shape,
  })
  .strict();
type ModelRecipePatchCommand = z.infer<typeof modelRecipePatchCommandSchema>;
type EditableBrowserModelGeometry = Extract<
  GeometryRecipe,
  { kind: "generated" }
> & { job: BrowserModelingJob };

function editableModelRecipeGeometry(
  entity: Entity,
): EditableBrowserModelGeometry | undefined {
  const geometry = entity.geometry;
  if (
    entity.stage !== "ready" ||
    entity.geometrySourceId !== undefined ||
    geometry?.kind !== "generated" ||
    geometry.detail !== "refined"
  )
    return undefined;
  const job = geometry.job;
  if (
    !("backend" in job) ||
    job.backend !== "browser-manifold" ||
    (job.authoring !== undefined && !("generator" in job.authoring))
  )
    return undefined;
  const recipe = browserModelRecipeSchema.safeParse(job.recipe);
  if (!recipe.success || recipe.data.revision >= 2_147_483_647)
    return undefined;
  return geometry as EditableBrowserModelGeometry;
}

/** Whether at least one scene entity can accept a compact recipe patch. */
export function hasEditableModelRecipes(
  project: Pick<Project, "entities">,
): boolean {
  return project.entities.some((entity) => editableModelRecipeGeometry(entity));
}

function lowerModelRecipePatch(
  project: Pick<Project, "entities">,
  command: ModelRecipePatchCommand,
): ModelCommand {
  const entity = project.entities.find(({ id }) => id === command.id);
  const geometry = entity && editableModelRecipeGeometry(entity);
  if (!entity || !geometry)
    throw new SceneApplicationError(
      "That object does not have an editable browser model recipe.",
      { reason: "ineligible-model-recipe" },
    );
  if (geometry.job.recipe.revision !== command.expectedRevision)
    throw new SceneApplicationError(
      "That browser model recipe changed. Read the latest recipe before editing it again.",
      { reason: "stale-model-recipe" },
    );

  let recipe;
  try {
    recipe = patchBrowserModelRecipe(
      geometry.job.recipe,
      command,
      command.expectedRevision,
    );
  } catch (error) {
    throw new SceneApplicationError(
      error instanceof Error
        ? error.message
        : "The browser model recipe patch is invalid.",
      { reason: "invalid-model-recipe-patch" },
    );
  }

  return {
    type: "set_geometry",
    id: entity.id,
    geometry: {
      kind: "generated",
      collision: geometry.collision,
      job: { backend: "browser-manifold", recipe },
      detail: "refined",
      ...(geometry.tint === undefined ? {} : { tint: geometry.tint }),
    },
  };
}

type BrowserProceduralGeneratedGeometry = {
  kind: "generated";
  collision: "none" | "platform";
  job: BrowserProceduralModelingJob;
  detail: "refined";
  tint?: string;
};
type BrowserProceduralSetGeometryCommand = Omit<
  Extract<Command, { type: "set_geometry" }>,
  "geometry"
> & { geometry: BrowserProceduralGeneratedGeometry };
/** The model stream is canonical commands plus one browser-only source command. */
export type ModelCommand = Command | BrowserProceduralSetGeometryCommand;

function normalizeDirectModelRecipeCommand(input: unknown) {
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input) ||
    !("type" in input) ||
    input.type !== "set_geometry" ||
    !("geometry" in input)
  )
    return;
  const { geometry } = input;
  if (
    typeof geometry !== "object" ||
    geometry === null ||
    Array.isArray(geometry) ||
    !("kind" in geometry) ||
    geometry.kind !== "generated" ||
    !("job" in geometry)
  )
    return;
  const { job } = geometry;
  if (
    typeof job !== "object" ||
    job === null ||
    Array.isArray(job) ||
    !("backend" in job) ||
    job.backend !== "browser-manifold" ||
    !("recipe" in job)
  )
    return;

  const recipe =
    pruneUnusedModelRecipeNodes(job.recipe) ??
    recoverBrowserModelRecipeOutput(job.recipe);
  if (recipe)
    return { ...input, geometry: { ...geometry, job: { ...job, recipe } } };
}

const compiledGeneratedGeometryCommandSchema = setGeometryCommandSchema(
  z
    .object({
      kind: z.literal("generated"),
      collision: z.enum(["none", "platform"]).default("none"),
      job: z
        .object({
          backend: z.literal("browser-manifold"),
          recipe: browserModelRecipeSchema,
          authoring: detailGeneratorProvenanceSchema.optional(),
        })
        .strict(),
      detail: z.literal("refined"),
      tint: color.optional(),
    })
    .strict(),
  true,
);

/** Parse advertised model output while preserving capability-specific errors. */
export function parseModelCommandForProcessing(
  input: unknown,
  localModeling: boolean,
  browserModeling: boolean,
  project?: Pick<Project, "entities">,
  compiledAssembly = false,
): ModelCommand {
  if (
    compiledAssembly &&
    browserModeling &&
    input &&
    typeof input === "object" &&
    "type" in input &&
    (input.type === "record_parametric_assembly" ||
      input.type === "record_interaction_prefab")
  )
    return input.type === "record_interaction_prefab"
      ? recordInteractionPrefabCommandSchema.parse(input)
      : recordParametricAssemblyCommandSchema.parse(input);
  input = normalizeGeneratedGeometryAssetPolicy(input);
  const schema = modelCommandSchemaForCapabilities(
    localModeling,
    browserModeling,
  );
  const advertised = schema.safeParse(input);
  if (advertised.success) {
    const command = advertised.data as ModelCommand;
    return command.type === "build_grid_layout"
      ? normalizeGridLayoutMerges(command)
      : command;
  }
  if (browserModeling) {
    const normalized = normalizeDirectModelRecipeCommand(input);
    if (normalized) {
      const result = schema.safeParse(normalized);
      if (result.success) return result.data as ModelCommand;
    }
  }
  // Server-compiled geometry (detail generator expansions and patches of
  // their recipes) carries the stored recipe shape and generator provenance.
  // Model-authored commands never reach this branch with compiledAssembly.
  if (compiledAssembly && browserModeling) {
    const compiled = compiledGeneratedGeometryCommandSchema.safeParse(input);
    if (compiled.success) return compiled.data as ModelCommand;
  }
  if (
    browserModeling &&
    project &&
    typeof input === "object" &&
    input !== null &&
    "type" in input &&
    input.type === "patch_model_recipe"
  )
    return lowerModelRecipePatch(
      project,
      modelRecipePatchCommandSchema.parse(input),
    );
  // Let the modeling policy produce its stable unavailable/unsupported error
  // for a job sent outside the advertised capability. Trusted model metadata
  // and canonical authoring metadata remain rejected by this fallback.
  const capabilityProbe = modelCommandSchemaForCapabilities(
    true,
    true,
  ).safeParse(input);
  if (
    capabilityProbe.success &&
    capabilityProbe.data.type === "set_geometry" &&
    capabilityProbe.data.geometry.kind === "generated" &&
    !("model" in capabilityProbe.data.geometry)
  )
    return capabilityProbe.data as ModelCommand;
  throw advertised.error;
}
const modelCommandJSONSchemaCache = new Map<string, object>();
export function modelCommandJSONSchemaForCapabilities(
  localModeling: boolean,
  browserModeling: boolean,
  recipePatches = false,
  representation: "expanded" | "shared" = "expanded",
  surfaceSlotEditing = false,
  strictWire = false,
  detailGenerators = DETAIL_GENERATORS_MODEL_FACING,
) {
  const key = `${localModeling ? 1 : 0}:${browserModeling ? 1 : 0}:${recipePatches ? 1 : 0}:${representation}:${surfaceSlotEditing ? 1 : 0}:${strictWire ? 1 : 0}:${detailGenerators ? 1 : 0}`;
  const cached = modelCommandJSONSchemaCache.get(key);
  if (cached) return cached;
  const commandSchema = modelCommandSchemaForCapabilities(
    localModeling,
    browserModeling,
    surfaceSlotEditing,
    detailGenerators,
  );
  const advertisedSchema =
    browserModeling && (recipePatches || strictWire)
      ? z.discriminatedUnion("type", [
          ...commandSchema.options,
          ...(recipePatches ? [modelRecipePatchCommandSchema] : []),
          ...(strictWire ? [bindInteractionPrefabSchema] : []),
        ])
      : commandSchema;
  const schema = z.toJSONSchema(advertisedSchema, {
    reused: representation === "shared" ? "ref" : "inline",
  });
  modelCommandJSONSchemaCache.set(key, schema);
  return schema;
}
export const envelopeSchema = z.object({
  version: z.literal(1),
  projectId: z.string(),
  runId: z.string(),
  operationId: z.string(),
  sequence: z.number().int().min(1),
  baseRevision: z.number().int().min(0),
  command: commandSchema,
});
export type Envelope = z.infer<typeof envelopeSchema>;
export type Cursor = { runId: string; sequence: number; seen: Set<string> };
export function blankProject(): Project {
  return {
    version: 1,
    id: crypto.randomUUID(),
    title: "An untitled little world",
    seed: 42,
    revision: 0,
    entities: [],
    environment: { sky: "#dceee9", ground: "#91b977", water: "#59bdbb" },
    messages: [],
  };
}
type AnchorCommand = Extract<
  Command,
  { type: "set_anchor" | "remove_anchor" | "align_anchors" }
>;

function findSceneAnchor(node: Entity | Group, name: string) {
  const anchor = node.anchors?.find((entry) => entry.name === name);
  if (!anchor)
    throw Error(`Scene node ${node.id} has no anchor named ${name}.`);
  return anchor;
}

function getAnchorCommandChanges(
  project: Project,
  source: Entity | Group,
  command: AnchorCommand,
): Partial<Pick<Entity, "anchors" | "position">> {
  if (command.type === "set_anchor") {
    const anchors = source.anchors ?? [];
    if (anchors.some(({ name }) => name === command.anchor.name))
      return {
        anchors: anchors.map((anchor) =>
          anchor.name === command.anchor.name ? command.anchor : anchor,
        ),
      };
    if (anchors.length >= MAX_SCENE_ANCHORS)
      throw Error(
        `Scene node ${source.id} reached its ${MAX_SCENE_ANCHORS}-anchor limit.`,
      );
    return { anchors: [...anchors, command.anchor] };
  }
  if (command.type === "remove_anchor") {
    findSceneAnchor(source, command.name);
    return {
      anchors: source.anchors!.filter(({ name }) => name !== command.name),
    };
  }

  const target =
    project.groups?.find(({ id }) => id === command.target.id) ??
    project.entities.find(({ id }) => id === command.target.id);
  if (!target)
    throw Error(`Anchor target ${command.target.id} does not exist.`);
  const sourceAnchor = findSceneAnchor(source, command.source.name);
  const targetAnchor = findSceneAnchor(target, command.target.name);
  const nextPosition = scenePosition.safeParse(
    computeAnchorAlignedLocalPosition(
      resolveSceneTransforms(project),
      source.id,
      sourceAnchor.position,
      target.id,
      targetAnchor.position,
    ),
  );
  if (!nextPosition.success)
    throw Error(
      `Anchor alignment would place ${source.id} outside the ±${MAX_SCENE_POSITION} m local position range.`,
    );
  return { position: nextPosition.data };
}

function duplicateEntity(
  source: Entity,
  command: z.infer<typeof duplicateEntityCommandSchema>,
): Entity {
  if (!canDuplicateEntity(source))
    throw Error("Only ready objects can be duplicated.");
  if (source.assetPolicy === "new-only" && source.geometry?.kind === "asset")
    throw Error("A new-only object cannot use a catalog asset.");
  const { geometrySourceId, ...original } = source;
  return {
    ...original,
    id: command.id,
    label: command.label,
    position: command.position,
    scale: command.scale ?? original.scale,
    ...(command.rotation !== undefined && { rotation: command.rotation }),
    ...(command.parentId !== undefined && { parentId: command.parentId }),
    ...(command.linked && { geometrySourceId: geometrySourceId ?? source.id }),
  };
}

function makeInstanceUnique(entities: Entity[], selected: Entity): Entity[] {
  const promoted =
    selected.geometrySourceId === undefined
      ? entities.find((entity) => entity.geometrySourceId === selected.id)
      : undefined;
  if (selected.geometrySourceId === undefined && !promoted)
    throw Error("That object already has independent geometry.");
  return entities.map((entity) => {
    if (entity === selected || entity === promoted) {
      const { geometrySourceId: _source, ...independent } = entity;
      return independent;
    }
    if (promoted && entity.geometrySourceId === selected.id)
      return { ...entity, geometrySourceId: promoted.id };
    return entity;
  });
}

function nextEntityAssetPolicy(
  entity: Entity,
  requested: EntityAssetPolicy | undefined,
): EntityAssetPolicy | undefined {
  if (entity.assetPolicy === "new-only") {
    if (requested === "catalog-allowed")
      throw Error("An object marked new-only cannot be downgraded.");
    return "new-only";
  }
  return requested ?? entity.assetPolicy;
}

function assertGeometryEditable(entity: Entity): void {
  if (entity.geometrySourceId !== undefined)
    throw Error(
      "Make this linked object unique before editing its shape or color.",
    );
}

function replaceSceneGeometry(
  entities: Entity[],
  source: Entity,
  geometry: GeometryRecipe | undefined,
  requestedPolicy: EntityAssetPolicy | undefined,
): Entity[] {
  assertGeometryEditable(source);
  const assetPolicy = nextEntityAssetPolicy(source, requestedPolicy);
  const linked = entities.filter(
    (entity) => entity.geometrySourceId === source.id,
  );
  const coarse = geometry?.detail === "coarse";
  if (coarse && linked.length)
    throw Error("Objects with linked copies require refined geometry.");
  if (
    geometry?.kind === "asset" &&
    (assetPolicy === "new-only" ||
      linked.some((entity) => entity.assetPolicy === "new-only"))
  )
    throw Error("A new-only object cannot use a catalog asset.");
  const slots = geometryMaterialSlotIds(geometry);
  return entities.map((entity) => {
    if (entity !== source && entity.geometrySourceId !== source.id)
      return entity;
    const retained = entity.surfaceSlots?.filter(({ slot }) => slots.has(slot));
    return {
      ...entity,
      geometry,
      ...(entity.surfaceSlots && {
        surfaceSlots: retained?.length ? retained : undefined,
      }),
      ...(geometry?.kind === "asset" && { surface: undefined }),
      ...(entity === source && { assetPolicy }),
      stage: coarse ? "coarse" : "ready",
    };
  });
}

export function applyOperation(
  project: Project,
  input: unknown,
  cursor: Cursor,
): { project: Project; cursor: Cursor } {
  const op = envelopeSchema.parse(input);
  if (cursor.seen.has(op.operationId)) return { project, cursor };
  if (op.projectId !== project.id || op.runId !== cursor.runId)
    throw Error("This change belongs to another world or an expired run.");
  if (op.sequence !== cursor.sequence + 1)
    throw Error(
      "A scene update arrived out of order. Retry from your saved world.",
    );
  if (op.baseRevision !== project.revision)
    throw Error(
      "Your world has a newer revision. This change was not applied.",
    );
  const c = op.command;
  let entities = project.entities;
  let groups = project.groups;
  let levelLayouts = project.levelLayouts;
  let environment = project.environment;
  let messages = project.messages;
  let game = project.game;
  let interactionPrefabs = project.interactionPrefabs;
  if (c.type === "reserve_entity" || c.type === "duplicate_entity") {
    const id = c.type === "reserve_entity" ? c.entity.id : c.id;
    if (
      entities.some((e) => e.id === id) ||
      groups?.some((group) => group.id === id)
    )
      throw new SceneApplicationError("Object already exists.", {
        reason: "duplicate-scene-id",
      });
    if (entities.length >= MAX_SCENE_ENTITIES)
      throw new SceneApplicationError(
        `This world reached its ${MAX_SCENE_ENTITIES}-object limit.`,
        { reason: "entity-limit" },
      );
    if (c.type === "duplicate_entity") {
      const source = entities.find((entity) => entity.id === c.sourceId);
      if (!source) throw Error("The source object no longer exists.");
      entities = [...entities, duplicateEntity(source, c)];
    } else {
      if (c.entity.geometrySourceId !== undefined)
        throw Error("Create linked objects with duplicate_entity.");
      if (
        c.entity.assetPolicy === "new-only" &&
        c.entity.geometry?.kind === "asset"
      )
        throw Error("A new-only object cannot use a catalog asset.");
      entities = [...entities, { ...c.entity, stage: "seed" }];
    }
  } else if (c.type === "build_grid_layout") {
    if ((groups?.length ?? 0) >= MAX_SCENE_GROUPS)
      throw new SceneApplicationError(
        `This world reached its ${MAX_SCENE_GROUPS}-group limit.`,
        { reason: "group-limit" },
      );
    const layout = buildGridLayout(c);
    if (entities.length + layout.entities.length > MAX_SCENE_ENTITIES)
      throw new SceneApplicationError(
        `The layout would exceed this world's ${MAX_SCENE_ENTITIES}-object limit.`,
        { reason: "entity-limit" },
      );
    const occupied = new Set([
      ...entities.map(({ id }) => id),
      ...(groups ?? []).map(({ id }) => id),
    ]);
    if (
      occupied.has(layout.group.id) ||
      layout.entities.some(({ id }) => occupied.has(id))
    )
      throw new SceneApplicationError(
        "A grid layout identifier already exists.",
        {
          reason: "duplicate-scene-id",
        },
      );
    groups = [...(groups ?? []), layout.group];
    entities = [...entities, ...layout.entities];
  } else if (
    c.type === "build_level_layout" ||
    c.type === "revise_level_zone"
  ) {
    try {
      if (c.type === "build_level_layout") {
        const change = applyBuildLevelLayout(project, c);
        const { type: _type, ...spec } = c;
        groups = change.groups;
        entities = change.entities;
        levelLayouts = [...(levelLayouts ?? []), spec];
      } else {
        const spec = levelLayouts?.find(({ id }) => id === c.levelId);
        if (!spec)
          throw new SceneApplicationError(
            "This level layout no longer exists.",
            {
              reason: "missing-level-layout",
            },
          );
        const revised = reviseLevelLayout(spec, project, c);
        groups = revised.change.groups;
        entities = revised.change.entities;
        levelLayouts = levelLayouts?.map((layout) =>
          layout === spec ? revised.spec : layout,
        );
      }
    } catch (error) {
      if (!(error instanceof LevelLayoutError)) throw error;
      throw new SceneApplicationError(error.message, {
        reason: "invalid-level-layout",
        levelLayoutIssue: error.code,
      });
    }
  } else if (c.type === "set_surface_decal") {
    const target = entities.find(({ id }) => id === c.targetId);
    const previous = entities.find(({ id }) => id === c.id);
    if (
      !target ||
      target.geometry?.kind === "decal" ||
      target.stage !== "ready" ||
      target.geometry?.detail === "coarse"
    )
      throw Error("Place the decal on an existing, ready object.");
    if (
      (previous && previous.geometry?.kind !== "decal") ||
      groups?.some(({ id }) => id === c.id)
    )
      throw Error("That decal ID is already used by another object.");
    if (!previous && entities.length >= MAX_SCENE_ENTITIES)
      throw new SceneApplicationError(
        `This world reached its ${MAX_SCENE_ENTITIES}-object limit.`,
        { reason: "entity-limit" },
      );
    const decal: Entity = {
      ...previous,
      id: c.id,
      label: c.label,
      position: c.position,
      rotation: surfaceDecalRotation(c.normal, c.rollDegrees),
      scale: [1, 1, 1],
      color: c.color,
      surface: c.surface && { ...c.surface, projection: "xy" },
      geometry: {
        kind: "decal",
        detail: "refined",
        targetId: c.targetId,
        shape: c.shape,
        width: c.width,
        height: c.height,
      },
      stage: "ready",
    };
    entities = previous
      ? entities.map((entity) => (entity === previous ? decal : entity))
      : [...entities, decal];
  } else if (c.type === "create_group") {
    if (
      entities.some((e) => e.id === c.group.id) ||
      groups?.some((group) => group.id === c.group.id)
    )
      throw new SceneApplicationError("Object already exists.", {
        reason: "duplicate-scene-id",
      });
    if ((groups?.length ?? 0) >= MAX_SCENE_GROUPS)
      throw new SceneApplicationError(
        `This world reached its ${MAX_SCENE_GROUPS}-group limit.`,
        { reason: "group-limit" },
      );
    if (c.group.parentId === c.group.id)
      throw new SceneApplicationError("A group cannot parent itself.", {
        reason: "self-parent",
      });
    if (c.group.parentId && !groups?.some(({ id }) => id === c.group.parentId))
      throw new SceneApplicationError(
        "Create the parent group before adding its children.",
        { reason: "missing-group-parent" },
      );
    groups = [...(groups ?? []), c.group];
  } else if (c.type === "record_interaction_prefab") {
    const { prefab } = c;
    const existing = interactionPrefabs ?? [];
    const current = existing.find(({ spec }) => spec.id === prefab.spec.id);
    if (
      (current?.revision ?? null) !== c.expectedRevision ||
      prefab.revision !== (current ? current.revision + 1 : 0) ||
      (current &&
        (current.spec.kind !== prefab.spec.kind ||
          current.spec.targetId !== prefab.spec.targetId))
    )
      throw Error("The interaction revision has changed.");
    interactionPrefabs = current
      ? existing.map((entry) => (entry === current ? prefab : entry))
      : [...existing, prefab];
  } else if (c.type === "record_parametric_assembly") {
    const group = groups?.find(({ id }) => id === c.id);
    if (!group)
      throw new SceneApplicationError("The assembly group no longer exists.", {
        reason: "missing-parametric-assembly",
      });
    const revision = group.assembly?.revision ?? null;
    if (
      revision !== c.expectedRevision ||
      c.assembly.revision !== (revision === null ? 0 : revision + 1) ||
      (group.assembly && group.assembly.template !== c.assembly.template)
    )
      throw new SceneApplicationError("The assembly parameters have changed.", {
        reason: "stale-parametric-assembly",
      });
    groups = groups!.map((candidate) =>
      candidate === group ? { ...group, assembly: c.assembly } : candidate,
    );
  } else if (c.type === "remove_group") {
    const existingGroup = groups?.find((group) => group.id === c.id);
    if (!existingGroup) throw Error("That group no longer exists.");
    if (
      groups?.some((group) => group.parentId === c.id) ||
      entities.some((entity) => entity.parentId === c.id)
    )
      throw Error("A group with children cannot be removed.");
    groups = groups!.filter((group) => group.id !== c.id);
    levelLayouts = levelLayouts?.filter(
      ({ id }) => levelRootGroupId(id) !== c.id,
    );
  } else if (c.type === "set_environment") {
    const artDirection = applyArtDirectionPatch(
      environment.artDirection,
      c.artDirection,
    );
    environment = {
      sky: c.sky ?? environment.sky,
      ground: c.ground ?? environment.ground,
      water: c.water ?? environment.water,
      ...(artDirection && { artDirection }),
    };
  } else if (c.type === "set_game") {
    if (c.game) {
      const stages = new Map(entities.map(({ id, stage }) => [id, stage]));
      let missingEntityRefs = 0;
      let unreadyEntityRefs = 0;
      let firstUnavailable: string | undefined;
      for (const id of collectGameProgramEntityIds(c.game)) {
        const stage = stages.get(id);
        if (stage === "ready") continue;
        firstUnavailable ??= id;
        if (stage === undefined) missingEntityRefs++;
        else unreadyEntityRefs++;
      }
      if (firstUnavailable !== undefined)
        throw new SceneApplicationError(
          `Unknown game-program entity: ${firstUnavailable}`,
          {
            reason: missingEntityRefs
              ? "missing-game-entity"
              : "unready-game-entity",
            missingEntityRefs,
            unreadyEntityRefs,
          },
        );
    }
    game = c.game ?? undefined;
  } else if (c.type === "patch_game_module") {
    if (!game)
      throw new SceneApplicationError("Build the game's modules first.", {
        reason: "missing-game-module",
      });
    const { moduleId, expectedRevision, module } = c;
    try {
      game = editGameModule(game, { moduleId, expectedRevision, module });
    } catch (error) {
      if (!(error instanceof GameModuleEditError)) throw error;
      const reason =
        error.reason === "stale"
          ? "stale-game-module"
          : error.reason === "missing"
            ? "missing-game-module"
            : "invalid-game-module";
      throw new SceneApplicationError(
        "The game module edit could not be applied.",
        {
          reason,
        },
      );
    }
  } else if (c.type === "set_grid_spawn") {
    // The resolver requires an existing game with grid controls.
    const spawn = resolveGridSpawn(project, c);
    game = { ...game!, spawn };
  } else if (c.type === "commit_revision") {
    messages = [...messages, { role: "assistant", text: c.message }];
  } else if (c.type === "set_group_transform") {
    const existingGroup = groups?.find((group) => group.id === c.id);
    if (!existingGroup) throw Error("That group no longer exists.");
    groups = groups!.map((group) =>
      group.id !== c.id
        ? group
        : {
            ...group,
            position: c.position ?? group.position,
            rotation: c.rotation ?? group.rotation,
            scale: c.scale ?? group.scale,
          },
    );
  } else if (c.type === "set_parent") {
    const existingGroup = groups?.find((group) => group.id === c.id);
    const existingEntity = entities.find((entity) => entity.id === c.id);
    if (!existingGroup && !existingEntity)
      throw Error("That scene object no longer exists.");
    if (existingEntity?.geometry?.kind === "decal")
      throw Error("Use set_surface_decal to change a decal's target.");

    const candidateGroups = existingGroup
      ? groups!.map((group) =>
          group.id === c.id ? { ...group, parentId: c.parentId } : group,
        )
      : groups;
    const candidateEntities = existingEntity
      ? entities.map((entity) =>
          entity.id === c.id ? { ...entity, parentId: c.parentId } : entity,
        )
      : entities;
    const currentScene = resolveSceneTransforms({
      groups,
      entities,
    });
    // Validate parent namespace, cycles, and depth before doing any matrix
    // work. The candidate is still private, so every failure is atomic.
    const candidateScene = resolveSceneTransforms({
      groups: candidateGroups,
      entities: candidateEntities,
    });
    let nextGroups = candidateGroups;
    let nextEntities = candidateEntities;
    if (c.keepWorldTransform) {
      const oldWorld = currentScene.get(c.id)!.worldMatrix;
      const parentWorld =
        c.parentId === null
          ? undefined
          : candidateScene.groups.get(c.parentId)!.worldMatrix;
      const local = computeKeepWorldLocalTRS(oldWorld, parentWorld);
      if (existingGroup)
        nextGroups = candidateGroups!.map((group) =>
          group.id !== c.id
            ? group
            : {
                ...group,
                position: mutableVector(local.position),
                rotation: mutableVector(local.rotation),
                scale: mutableVector(local.scale),
                parentId: c.parentId,
              },
        );
      else
        nextEntities = candidateEntities.map((entity) =>
          entity.id !== c.id
            ? entity
            : {
                ...entity,
                position: mutableVector(local.position),
                rotation: mutableVector(local.rotation),
                scale: mutableVector(local.scale),
                parentId: c.parentId,
              },
        );
    }
    groups = nextGroups;
    entities = nextEntities;
  } else if (
    c.type === "set_anchor" ||
    c.type === "remove_anchor" ||
    c.type === "align_anchors"
  ) {
    const id = c.type === "align_anchors" ? c.source.id : c.id;
    const group = groups?.find((node) => node.id === id);
    const node = group ?? entities.find((entity) => entity.id === id);
    if (!node) throw Error(`Anchor scene node ${id} does not exist.`);
    const changes = getAnchorCommandChanges(project, node, c);
    if (group)
      groups = groups!.map((candidate) =>
        candidate.id === id ? { ...candidate, ...changes } : candidate,
      );
    else
      entities = entities.map((entity) =>
        entity.id === id ? { ...entity, ...changes } : entity,
      );
  } else {
    const existing = entities.find((e) => e.id === c.id);
    if (!existing) throw Error("That object no longer exists.");
    if (c.type === "set_light") {
      if (
        c.light &&
        !existing.light &&
        entities.filter(({ light }) => light).length >= MAX_ENTITY_LIGHTS
      )
        throw Error("This world already has eight local lights.");
      entities = entities.map((entity) =>
        entity.id === c.id
          ? { ...entity, light: c.light ?? undefined }
          : entity,
      );
    } else if (c.type === "set_catalog_part") {
      const recipe = existing.geometry;
      if (existing.stage !== "ready" || recipe?.kind !== "asset")
        throw Error("Choose a ready catalog model with editable source parts.");
      if (
        !requirePlaybackAsset(recipe.assetId).runtimeProfile?.parts?.some(
          ({ id }) => id === c.partId,
        )
      )
        throw Error(
          "This source mesh part is unavailable in the selected model.",
        );
      const edits = new Map(
        recipe.partEdits?.map((edit) => [edit.partId, edit]),
      );
      if (c.edit)
        edits.set(c.partId, {
          ...edits.get(c.partId),
          ...c.edit,
          partId: c.partId,
        });
      else edits.delete(c.partId);
      entities = replaceSceneGeometry(
        entities,
        existing,
        {
          ...recipe,
          partEdits: edits.size
            ? [...edits.values()].sort((left, right) =>
                left.partId.localeCompare(right.partId),
              )
            : undefined,
        },
        undefined,
      );
    } else if (c.type === "set_label") {
      entities = entities.map((entity) =>
        entity.id === c.id ? { ...entity, label: c.label } : entity,
      );
    } else if (c.type === "set_surface") {
      if (c.surface && existing.geometry?.kind === "asset")
        throw Error("Apply surface materials to an original scene object.");
      let appearance: Partial<
        Pick<Entity, "surface" | "surfaceSlots" | "geometry">
      >;
      if (c.slot !== undefined) {
        if (!geometryMaterialSlotIds(existing.geometry).has(c.slot))
          throw Error("This surface needs an existing material node.");
        const retained = (existing.surfaceSlots ?? []).filter(
          ({ slot }) => slot !== c.slot,
        );
        if (c.surface) retained.push({ slot: c.slot, surface: c.surface });
        retained.sort((a, b) =>
          a.slot < b.slot ? -1 : a.slot > b.slot ? 1 : 0,
        );
        appearance = { surfaceSlots: retained.length ? retained : undefined };
      } else {
        appearance = { surface: c.surface ?? undefined };
        // A new whole finish shows its own colours, replacing an earlier
        // recolour; a later recolour tints the finish (tintSurfaceMaps).
        // Linked copies share one recipe, so theirs keeps its tint.
        if (
          c.surface &&
          existing.geometry?.tint !== undefined &&
          existing.geometrySourceId === undefined &&
          !entities.some((entity) => entity.geometrySourceId === c.id)
        ) {
          const geometry = { ...existing.geometry };
          delete geometry.tint;
          appearance.geometry = geometry;
        }
      }
      entities = entities.map((entity) =>
        entity.id === c.id ? { ...entity, ...appearance } : entity,
      );
    } else if (c.type === "remove_entity") {
      if (entities.some((entity) => entity.geometrySourceId === c.id))
        throw Error("An object with linked copies cannot be removed.");
      if (game && interactionPrefabs?.length) {
        const removed = interactionPrefabs.filter(({ spec }) =>
          interactionPrefabEntityIds(spec).includes(c.id),
        );
        for (const { spec } of removed)
          game = withoutInteractionPrefabRules(game, spec, existing);
        const retained = interactionPrefabs.filter(
          (entry) => !removed.includes(entry),
        );
        interactionPrefabs = retained.length ? retained : undefined;
      }
      if (
        entities.some((entity) => entity.attachment?.parentEntityId === c.id)
      ) {
        const scene = resolveSceneTransforms({ groups, entities });
        entities = entities.map((entity) => {
          if (entity.attachment?.parentEntityId !== c.id) return entity;
          const pose = computeKeepWorldLocalTRS(
            scene.entities.get(entity.id)!.worldMatrix,
          );
          return {
            ...entity,
            position: mutableVector(pose.position),
            rotation: mutableVector(pose.rotation),
            scale: mutableVector(pose.scale),
            attachment: undefined,
          };
        });
      }
      entities = entities.filter(
        (entity) =>
          entity.id !== c.id &&
          (entity.geometry?.kind !== "decal" ||
            entity.geometry.targetId !== c.id),
      );
    } else if (c.type === "make_instance_unique") {
      entities = makeInstanceUnique(entities, existing);
    } else if (c.type === "set_geometry") {
      if (c.geometry.kind === "decal" || existing.geometry?.kind === "decal")
        throw Error("Use set_surface_decal to edit a decal's geometry.");
      if (
        existing.geometry?.kind === "asset" &&
        (c.geometry.kind !== "asset" ||
          c.geometry.assetId !== existing.geometry.assetId) &&
        entities.some((entity) => entity.attachment?.parentEntityId === c.id)
      )
        throw Error(
          "Detach the object's catalog attachments before replacing its model.",
        );
      if (
        c.geometry.detail !== "refined" &&
        game &&
        collectGameProgramEntityIds(game).includes(c.id)
      )
        throw Error(
          "Objects used by game rules require refined geometry. Replace the rules before using coarse geometry.",
        );
      const geometry =
        c.geometry.kind === "asset" &&
        existing.geometry?.kind === "asset" &&
        c.geometry.assetId === existing.geometry.assetId
          ? { ...c.geometry, partEdits: existing.geometry.partEdits }
          : c.geometry;
      entities = replaceSceneGeometry(
        entities,
        existing,
        geometry,
        c.assetPolicy,
      );
    } else {
      const assetPolicy = nextEntityAssetPolicy(existing, c.assetPolicy);
      if (c.assetPolicy === "new-only" && existing.geometry?.kind === "asset")
        throw Error(
          "A catalog object must be replaced before it is marked new-only.",
        );
      if (c.type === "set_material") {
        const nextColor = c.color;
        if (nextColor !== undefined) assertGeometryEditable(existing);
        const geometry =
          existing.geometry && nextColor !== undefined
            ? { ...existing.geometry, tint: nextColor }
            : existing.geometry;
        entities = entities.map((entity) => {
          const appearance =
            nextColor === undefined ? {} : { color: nextColor, geometry };
          if (entity === existing) {
            const { materialRole: _previousRole, ...others } = entity;
            return {
              ...others,
              ...appearance,
              assetPolicy,
              ...(c.materialRole && { materialRole: c.materialRole }),
            };
          }
          return nextColor !== undefined && entity.geometrySourceId === c.id
            ? { ...entity, ...appearance }
            : entity;
        });
      } else {
        const detachedTransform =
          c.type === "set_transform" &&
          c.attachment === null &&
          existing.attachment
            ? computeKeepWorldLocalTRS(
                resolveSceneTransforms({ groups, entities }).entities.get(
                  existing.id,
                )!.worldMatrix,
              )
            : undefined;
        entities = entities.map((entity) =>
          entity !== existing
            ? entity
            : c.type === "set_behavior"
              ? { ...entity, behavior: c.behavior, assetPolicy }
              : {
                  ...entity,
                  position: mutableVector(
                    c.position ??
                      detachedTransform?.position ??
                      entity.position,
                  ),
                  ...(detachedTransform && {
                    rotation: mutableVector(detachedTransform.rotation),
                  }),
                  ...(c.rotation !== undefined && { rotation: c.rotation }),
                  scale: mutableVector(
                    c.scale ?? detachedTransform?.scale ?? entity.scale,
                  ),
                  ...(c.attachment !== undefined && {
                    attachment: c.attachment ?? undefined,
                  }),
                  assetPolicy,
                },
        );
      }
    }
  }
  const next: Project = withoutStaleAuthoringProgress({
    ...project,
    ...(groups === undefined ? {} : { groups }),
    ...(levelLayouts === undefined ? {} : { levelLayouts }),
    ...(interactionPrefabs === project.interactionPrefabs
      ? {}
      : { interactionPrefabs }),
    entities,
    environment,
    messages,
    game,
    revision: project.revision + 1,
  });
  projectSchema.parse(next);
  return {
    project: next,
    cursor: {
      runId: cursor.runId,
      sequence: op.sequence,
      seen: new Set([...cursor.seen, op.operationId]),
    },
  };
}

/**
 * Validate a model command stream without executing a browser-only source.
 * Procedural jobs advance the server shadow revision and mark their target
 * ready for subsequent command-reference checks; the browser store executes
 * and normalizes the source before applying the canonical operation.
 */
export function applyModelOperation(
  project: Project,
  input: unknown,
  cursor: Cursor,
): { project: Project; cursor: Cursor } {
  const raw = z
    .object({
      version: z.literal(1),
      projectId: z.string(),
      runId: z.string(),
      operationId: z.string(),
      sequence: z.number().int().min(1),
      baseRevision: z.number().int().min(0),
      command: z.unknown(),
    })
    .parse(input);
  const command = parseModelCommandForProcessing(
    raw.command,
    true,
    true,
    undefined,
    true,
  );
  if (cursor.seen.has(raw.operationId)) return { project, cursor };
  if (raw.projectId !== project.id || raw.runId !== cursor.runId)
    throw Error("This change belongs to another world or an expired run.");
  if (raw.sequence !== cursor.sequence + 1)
    throw Error(
      "A scene update arrived out of order. Retry from the saved world.",
    );
  if (raw.baseRevision !== project.revision)
    throw Error(
      "Your world has a newer revision. This change was not applied.",
    );
  if (
    command.type === "set_geometry" &&
    command.geometry.kind === "generated" &&
    "backend" in command.geometry.job &&
    command.geometry.job.backend === "browser-procedural"
  ) {
    const existing = project.entities.find(
      (entity) => entity.id === command.id,
    );
    if (!existing) throw Error("That object no longer exists.");
    if (
      project.entities.some(
        (entity) =>
          (entity === existing || entity.geometrySourceId === command.id) &&
          entity.surfaceSlots?.length,
      )
    )
      throw Error(
        "Use a browser-manifold recipe or clear named surface assignments before replacing this geometry with browser-procedural source.",
      );
    const next: Project = withoutStaleAuthoringProgress({
      ...project,
      // Keep the shadow ready while the browser resolves and bakes the source.
      entities: replaceSceneGeometry(
        project.entities,
        existing,
        undefined,
        command.assetPolicy,
      ),
      revision: project.revision + 1,
    });
    projectSchema.parse(next);
    return {
      project: next,
      cursor: {
        runId: cursor.runId,
        sequence: raw.sequence,
        seen: new Set([...cursor.seen, raw.operationId]),
      },
    };
  }
  return applyOperation(
    project,
    { ...raw, command: commandSchema.parse(command) },
    cursor,
  );
}

export function committed(project: Project, baseline?: Project): Project {
  const hierarchyPresent =
    project.groups !== undefined ||
    baseline?.groups !== undefined ||
    project.entities.some(
      (entity) =>
        entity.parentId !== undefined || entity.rotation !== undefined,
    ) ||
    baseline?.entities.some(
      (entity) =>
        entity.parentId !== undefined || entity.rotation !== undefined,
    ) === true;
  const checkpoint: Project = {
    ...project,
    entities: project.entities.flatMap((e) =>
      e.stage === "ready"
        ? [e]
        : (() => {
            const old = baseline?.entities.find(
              (candidate) =>
                candidate.id === e.id && candidate.stage === "ready",
            );
            if (!old) return [];
            if (
              !hierarchyPresent &&
              e.anchors === undefined &&
              old.anchors === undefined
            )
              return [old];
            // Recover geometry while keeping the current placement and anchors.
            // The old parent could have been removed during the run.
            const restored: Entity = {
              ...old,
              position: e.position,
              scale: e.scale,
            };
            if (e.rotation === undefined) delete restored.rotation;
            else restored.rotation = e.rotation;
            if (e.parentId === undefined) delete restored.parentId;
            else restored.parentId = e.parentId;
            if (e.anchors === undefined) delete restored.anchors;
            else restored.anchors = e.anchors;
            return [restored];
          })(),
    ),
  };
  return projectSchema.parse({
    ...checkpoint,
    entities: keepAttachedSurfaceDecals(checkpoint.entities),
  });
}
