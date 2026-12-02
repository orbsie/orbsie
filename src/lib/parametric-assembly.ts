import { Vector3 } from "three";
import { z } from "zod";
import {
  parseBrowserModelRecipe,
  type BrowserModelRecipe,
} from "./browser-modeling";
import {
  buildAssemblyTemplate,
  MAX_ASSEMBLY_RAIL_SECTIONS,
  authoredParametricAssemblySchema,
  parametricAssemblyIdSchema,
  parametricAssemblyRevisionSchema,
  parametricAssemblyTemplates,
  type AssemblyAttachmentDraft,
  type AuthoredParametricAssembly,
} from "./parametric-assembly-templates";
import {
  entitySchema,
  groupSchema,
  scenePosition,
  vector,
  type Entity,
  type Group,
  type ModelCommand,
  type Project,
} from "./protocol";
import { SceneApplicationError } from "./scene-application-error";
import {
  composeTransformMatrix,
  SCENE_TRANSFORM_TOLERANCE,
} from "./scene-transform";

const placement = {
  version: z.literal(1),
  id: parametricAssemblyIdSchema,
  label: z.string().min(1).max(100).regex(/\S/).optional(),
  parentId: z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .nullish(),
  position: scenePosition.default([0, 0, 0]),
  rotation: vector.optional(),
};
export const parametricAssemblySpecSchema = z
  .discriminatedUnion("template", [
    parametricAssemblyTemplates.openingFrame.extend(placement),
    parametricAssemblyTemplates.shaftAndSleeve.extend(placement),
    parametricAssemblyTemplates.curvedRailing.extend(placement),
  ])
  .refine(
    ({ id, parentId }) => parentId !== id && !parentId?.startsWith(`${id}--`),
    { path: ["parentId"], message: "Parent must be outside the assembly." },
  );
export type ParametricAssemblyInput = z.input<
  typeof parametricAssemblySpecSchema
>;
export type ParametricAssemblySpec = z.output<
  typeof parametricAssemblySpecSchema
>;

const reviseParametricAssemblySchema = z.strictObject({
  type: z.literal("revise_parametric_assembly"),
  id: parametricAssemblyIdSchema,
  expectedRevision: parametricAssemblyRevisionSchema,
  parameter: z.string().regex(/^[a-zA-Z]{1,32}$/),
  value: z.number(),
});

export const PARAMETRIC_ASSEMBLY_LIMITS = Object.freeze({
  maxComponents: 2 * MAX_ASSEMBLY_RAIL_SECTIONS + 1,
  maxAttachments: 2 * MAX_ASSEMBLY_RAIL_SECTIONS,
});

type Vec3 = Entity["position"];
type Socket = NonNullable<Entity["anchors"]>[number];
type SocketReference = { id: string; name: string };

export type ParametricAssemblyComponent = Entity & {
  key: string;
  anchors: Socket[];
  recipe: BrowserModelRecipe;
};

export type ParametricAssemblyAttachment = {
  id: string;
  source: SocketReference;
  target: SocketReference;
  /** Source position minus target position, in assembly-local meters. */
  offset: Vec3;
  sourcePosition: Vec3;
  targetPosition: Vec3;
};

export type CompiledParametricAssembly = {
  spec: ParametricAssemblySpec;
  group: Group;
  components: ParametricAssemblyComponent[];
  attachments: ParametricAssemblyAttachment[];
  commands: ModelCommand[];
};

function anchorCommands(id: string, anchors: Socket[]): ModelCommand[] {
  return anchors.map((anchor) => ({ type: "set_anchor", id, anchor }));
}

function compileAttachments(
  drafts: AssemblyAttachmentDraft[],
  components: ParametricAssemblyComponent[],
): ParametricAssemblyAttachment[] {
  const socketsByPart = new Map(
    components.map((component) => {
      const matrix = composeTransformMatrix(component);
      return [
        component.key,
        {
          id: component.id,
          sockets: new Map(
            component.anchors.map(({ name, position }) => [
              name,
              vector.parse(
                new Vector3(...position).applyMatrix4(matrix).toArray(),
              ),
            ]),
          ),
        },
      ];
    }),
  );

  function resolveSocket([key, name]: AssemblyAttachmentDraft["source"]) {
    const part = socketsByPart.get(key);
    const position = part?.sockets.get(name);
    if (!part || !position)
      throw new Error(
        `Assembly attachment references an unknown socket: ${key}/${name}.`,
      );
    return { ref: { id: part.id, name }, position };
  }

  const attachmentIds = new Set<string>();
  return drafts.map((draft) => {
    if (!/^[\w-]{1,48}$/.test(draft.id) || attachmentIds.has(draft.id))
      throw new Error(
        `Invalid or duplicate assembly attachment ID: ${draft.id}.`,
      );
    attachmentIds.add(draft.id);

    const source = resolveSocket(draft.source);
    const target = resolveSocket(draft.target);
    const offset = vector.parse(draft.offset ?? [0, 0, 0]);
    if (
      source.ref.id === target.ref.id ||
      source.position.some(
        (coordinate, axis) =>
          Math.abs(coordinate - target.position[axis] - offset[axis]) >
          SCENE_TRANSFORM_TOLERANCE,
      )
    )
      throw new Error(`Assembly attachment sockets do not match: ${draft.id}.`);

    return {
      id: draft.id,
      source: source.ref,
      target: target.ref,
      offset,
      sourcePosition: source.position,
      targetPosition: target.position,
    };
  });
}

/** Lower versioned input to independently editable scene parts and named anchors. */
export function compileParametricAssembly(
  input: unknown,
): CompiledParametricAssembly {
  const spec = parametricAssemblySpecSchema.parse(input);
  const draft = buildAssemblyTemplate(spec);
  if (
    draft.parts.length > PARAMETRIC_ASSEMBLY_LIMITS.maxComponents ||
    draft.attachments.length > PARAMETRIC_ASSEMBLY_LIMITS.maxAttachments
  )
    throw new Error("Assembly exceeds its part or attachment limit.");

  const group = groupSchema.parse({
    id: spec.id,
    label: spec.label ?? draft.label,
    position: spec.position,
    ...(spec.rotation !== undefined && { rotation: spec.rotation }),
    ...(spec.parentId !== undefined && { parentId: spec.parentId }),
    anchors: draft.sockets,
    assembly: {
      version: spec.version,
      revision: 0,
      template: spec.template,
      parameters: spec.parameters,
    },
  });
  const partKeys = new Set<string>();
  const components: ParametricAssemblyComponent[] = draft.parts.map((part) => {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(part.key) || partKeys.has(part.key))
      throw new Error(
        `Invalid or duplicate assembly component key: ${part.key}.`,
      );
    partKeys.add(part.key);

    const { anchors = [], ...entity } = entitySchema.parse({
      id: `${spec.id}--${part.key}`,
      parentId: spec.id,
      label: part.label,
      color: part.color,
      position: part.position,
      ...(part.rotation !== undefined && { rotation: part.rotation }),
      anchors: part.sockets,
    });
    return {
      ...entity,
      key: part.key,
      anchors,
      recipe: parseBrowserModelRecipe(part.recipe),
    };
  });
  const attachments = compileAttachments(draft.attachments, components);

  const { anchors = [], assembly, ...groupWithoutAnchors } = group;
  const commands: ModelCommand[] = [
    { type: "create_group", group: groupWithoutAnchors },
    ...components.flatMap(
      ({ key: _key, recipe, anchors: _anchors, ...entity }): ModelCommand[] => [
        { type: "reserve_entity", entity },
        {
          type: "set_geometry",
          id: entity.id,
          geometry: {
            kind: "generated",
            detail: "refined",
            collision: "none",
            job: { backend: "browser-manifold", recipe },
          },
        },
      ],
    ),
    ...anchorCommands(group.id, anchors),
    ...components.flatMap(({ id, anchors }) => anchorCommands(id, anchors)),
    {
      type: "record_parametric_assembly",
      id: group.id,
      expectedRevision: null,
      assembly: assembly!,
    },
  ];
  return { spec, group, components, attachments, commands };
}

function sameValue(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sameRecipe(left: BrowserModelRecipe, right: BrowserModelRecipe) {
  return left.output === right.output && sameValue(left.nodes, right.nodes);
}

function customizedPart(): never {
  throw new SceneApplicationError(
    "An assembly part or socket was independently changed.",
    {
      reason: "customized-parametric-assembly",
    },
  );
}

function revisedSockets(
  live: Pick<Group, "id" | "anchors">,
  before: Pick<Group, "anchors">,
  after: Pick<Group, "anchors">,
): ModelCommand[] {
  return (after.anchors ?? []).flatMap((anchor) => {
    const previous = before.anchors?.find(({ name }) => name === anchor.name);
    const current = live.anchors?.find(({ name }) => name === anchor.name);
    if (!previous || !sameValue(current, previous)) customizedPart();
    return sameValue(previous, anchor) ? [] : anchorCommands(live.id, [anchor]);
  });
}

/** Revise one dimension using only the physical changes implied by the template. */
export function reviseParametricAssembly(
  project: Project,
  input: unknown,
): ModelCommand[] {
  const change = reviseParametricAssemblySchema.parse(input);
  const group = project.groups?.find(({ id }) => id === change.id);
  if (!group?.assembly)
    throw new SceneApplicationError(
      "This group has no saved assembly parameters.",
      {
        reason: "missing-parametric-assembly",
      },
    );
  const current = group.assembly;
  if (change.expectedRevision !== current.revision)
    throw new SceneApplicationError("The assembly parameters have changed.", {
      reason: "stale-parametric-assembly",
    });

  const next = authoredParametricAssemblySchema.safeParse({
    ...current,
    revision: current.revision + 1,
    parameters: { ...current.parameters, [change.parameter]: change.value },
  });
  if (!next.success || sameValue(current.parameters, next.data.parameters))
    throw new SceneApplicationError(
      "The dimension must change and stay within the template's limits.",
      {
        reason: "invalid-parametric-assembly-edit",
      },
    );

  const compileSaved = ({
    revision: _revision,
    ...spec
  }: AuthoredParametricAssembly) =>
    compileParametricAssembly({ id: group.id, ...spec });
  const before = compileSaved(current);
  const after = compileSaved(next.data);
  if (
    !sameValue(
      before.components.map(({ id }) => id),
      after.components.map(({ id }) => id),
    )
  )
    throw new SceneApplicationError(
      "This edit changes the assembly's part layout.",
      {
        reason: "invalid-parametric-assembly-edit",
      },
    );
  const transforms: ModelCommand[] = [];
  const geometryChanges: ModelCommand[] = [];
  const sockets = revisedSockets(group, before.group, after.group);
  for (const [index, part] of after.components.entries()) {
    const original = before.components[index];
    const live = project.entities.find(({ id }) => id === part.id);
    const geometry = live?.geometry;
    if (
      !live ||
      live.parentId !== group.id ||
      live.stage !== "ready" ||
      live.geometrySourceId !== undefined ||
      !sameValue(live.position, original.position) ||
      !sameValue(live.rotation, original.rotation) ||
      !sameValue(live.scale, original.scale) ||
      geometry?.kind !== "generated" ||
      !("backend" in geometry.job) ||
      geometry.job.backend !== "browser-manifold" ||
      geometry.job.authoring ||
      !sameRecipe(geometry.job.recipe, original.recipe)
    )
      customizedPart();

    if (
      !sameValue(original.position, part.position) ||
      !sameValue(original.rotation, part.rotation)
    ) {
      transforms.push({
        type: "set_transform",
        id: part.id,
        position: part.position,
        ...(part.rotation && { rotation: part.rotation }),
      });
    }
    if (!sameRecipe(original.recipe, part.recipe)) {
      if (
        project.entities.some(
          ({ geometrySourceId }) => geometrySourceId === part.id,
        )
      )
        customizedPart();
      const recipe = parseBrowserModelRecipe({
        ...part.recipe,
        revision: geometry.job.recipe.revision + 1,
      });
      geometryChanges.push({
        type: "set_geometry",
        id: part.id,
        geometry: {
          kind: "generated",
          collision: geometry.collision,
          detail: "refined",
          tint: geometry.tint,
          job: { backend: "browser-manifold", recipe },
        },
      });
    }
    sockets.push(...revisedSockets(live, original, part));
  }
  return [
    ...transforms,
    ...geometryChanges,
    ...sockets,
    {
      type: "record_parametric_assembly",
      id: group.id,
      expectedRevision: current.revision,
      assembly: next.data,
    },
  ];
}
