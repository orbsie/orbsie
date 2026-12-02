import { Vector3 } from "three";
import {
  parseBrowserModelRecipe,
  type BrowserModelRecipe,
} from "./browser-modeling";
import {
  buildAssemblyTemplate,
  MAX_ASSEMBLY_RAIL_SECTIONS,
  parametricAssemblySpecSchema,
  type AssemblyAttachmentDraft,
  type ParametricAssemblySpec,
} from "./parametric-assembly-templates";
import {
  entitySchema,
  groupSchema,
  vector,
  type Entity,
  type Group,
  type ModelCommand,
} from "./protocol";
import {
  composeTransformMatrix,
  SCENE_TRANSFORM_TOLERANCE,
} from "./scene-transform";

export {
  parametricAssemblySpecSchema,
  type ParametricAssemblyInput,
  type ParametricAssemblySpec,
} from "./parametric-assembly-templates";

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

  const { anchors = [], ...groupWithoutAnchors } = group;
  const commands: ModelCommand[] = [
    { type: "create_group", group: groupWithoutAnchors },
    ...anchorCommands(group.id, anchors),
    ...components.flatMap(
      ({ key: _key, recipe, anchors, ...entity }): ModelCommand[] => [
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
        ...anchorCommands(entity.id, anchors),
      ],
    ),
  ];
  return { spec, group, components, attachments, commands };
}
