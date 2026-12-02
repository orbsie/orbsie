import { z } from "zod";
import type { BrowserModelNode, BrowserModelRecipe } from "./browser-modeling";
import { scenePosition, vector, type Entity } from "./protocol";

export const MAX_ASSEMBLY_RAIL_SECTIONS = 8;

const assemblyId = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/)
  .refine((id) => !id.includes("--"), "Assembly IDs cannot contain '--'.");
const sharedFields = {
  version: z.literal(1),
  id: assemblyId,
  label: z.string().min(1).max(100).regex(/\S/).optional(),
  parentId: z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .nullish(),
  position: scenePosition.default([0, 0, 0]),
  rotation: vector.optional(),
};

const openingFrame = z.strictObject({
  ...sharedFields,
  template: z.literal("opening-frame"),
  parameters: z.strictObject({
    openingWidth: z.number().min(0.2).max(24),
    openingHeight: z.number().min(0.2).max(16),
    memberWidth: z.number().min(0.025).max(1),
    depth: z.number().min(0.025).max(2),
    sill: z.boolean().default(true),
  }),
});
const shaftAndSleeve = z.strictObject({
  ...sharedFields,
  template: z.literal("shaft-and-sleeve"),
  parameters: z
    .strictObject({
      shaftRadius: z.number().min(0.02).max(2),
      shaftLength: z.number().min(0.05).max(8),
      sleeveLength: z.number().min(0.05).max(8),
      wallThickness: z.number().min(0.01).max(1),
      radialClearance: z.number().min(0.001).max(0.15),
      insertionDepth: z.number().min(0.001).max(8),
    })
    .refine(
      ({ insertionDepth, shaftLength, sleeveLength }) =>
        insertionDepth <= shaftLength && insertionDepth <= sleeveLength,
      {
        message: "Insertion depth cannot exceed either part's length.",
        path: ["insertionDepth"],
      },
    ),
});
const curvedRailing = z.strictObject({
  ...sharedFields,
  template: z.literal("curved-railing"),
  parameters: z
    .strictObject({
      radius: z.number().min(0.5).max(20),
      sweepDegrees: z.number().min(15).max(240),
      height: z.number().min(0.1).max(5),
      railRadius: z.number().min(0.015).max(0.5),
      postRadius: z.number().min(0.015).max(0.5),
      sections: z.number().int().min(1).max(MAX_ASSEMBLY_RAIL_SECTIONS),
    })
    .superRefine(
      (
        { radius, sweepDegrees, height, railRadius, postRadius, sections },
        ctx,
      ) => {
        const halfSectionAngle = (sweepDegrees * Math.PI) / (360 * sections);
        if (radius * Math.sin(halfSectionAngle) <= postRadius)
          ctx.addIssue({
            code: "custom",
            path: ["postRadius"],
            message: "Rail posts need a gap between adjacent posts.",
          });
        if (railRadius >= height || railRadius > radius / 3)
          ctx.addIssue({
            code: "custom",
            path: ["railRadius"],
            message:
              "Rail radius must be below its height and at most one third of the arc radius.",
          });
      },
    ),
});

const assemblyTemplatesSchema = z.discriminatedUnion("template", [
  openingFrame,
  shaftAndSleeve,
  curvedRailing,
]);
export const parametricAssemblySpecSchema = assemblyTemplatesSchema.refine(
  ({ id, parentId }) => parentId !== id && !parentId?.startsWith(`${id}--`),
  { path: ["parentId"], message: "Parent must be outside the assembly." },
);

export type ParametricAssemblyInput = z.input<
  typeof parametricAssemblySpecSchema
>;
export type ParametricAssemblySpec = z.output<
  typeof parametricAssemblySpecSchema
>;

type Vec3 = Entity["position"];
type Socket = NonNullable<Entity["anchors"]>[number];

export type AssemblyPartDraft = {
  key: string;
  label: string;
  color: string;
  position: Vec3;
  rotation?: Vec3;
  sockets: Socket[];
  recipe: BrowserModelRecipe;
};
type SocketReference = [part: string, socket: string];
export type AssemblyAttachmentDraft = {
  id: string;
  source: SocketReference;
  target: SocketReference;
  offset?: Vec3;
};
type AssemblyDraft = {
  label: string;
  sockets: Socket[];
  parts: AssemblyPartDraft[];
  attachments: AssemblyAttachmentDraft[];
};

function socket(name: string, position: Vec3): Socket {
  return { name, position };
}

function recipe(
  output: string,
  ...nodes: BrowserModelNode[]
): BrowserModelRecipe {
  return { version: 1, revision: 0, output, nodes };
}

function centeredBox(id: string, size: Vec3): BrowserModelRecipe {
  return recipe(id, { id, kind: "box", size });
}

function cylinder(id: string, radius: number, depth: number): BrowserModelNode {
  return { id, kind: "cylinder", axis: "y", radius, depth, segments: 32 };
}

function buildOpeningFrame({
  openingWidth,
  openingHeight,
  memberWidth,
  depth,
  sill,
}: z.output<typeof openingFrame>["parameters"]): AssemblyDraft {
  const halfWidth = openingWidth / 2;
  const halfHeight = openingHeight / 2;
  const jambX = halfWidth + memberWidth / 2;
  const color = "#60747e";
  function jamb(side: "left" | "right", x: number): AssemblyPartDraft {
    return {
      key: `${side}-jamb`,
      label: side === "left" ? "Left jamb" : "Right jamb",
      color,
      position: [x, halfHeight, 0],
      sockets: [
        socket("top-seat", [0, halfHeight, 0]),
        socket("bottom-seat", [0, -halfHeight, 0]),
      ],
      recipe: centeredBox("jamb-stock", [memberWidth, openingHeight, depth]),
    };
  }
  function rail(
    key: "head" | "sill",
    y: number,
    faceY: number,
  ): AssemblyPartDraft {
    return {
      key,
      label: key === "head" ? "Head rail" : "Sill rail",
      color,
      position: [0, y, 0],
      sockets: [
        socket("left-seat", [-jambX, faceY, 0]),
        socket("right-seat", [jambX, faceY, 0]),
      ],
      recipe: centeredBox("rail-stock", [
        openingWidth + 2 * memberWidth,
        memberWidth,
        depth,
      ]),
    };
  }
  const parts = [
    jamb("left", -jambX),
    jamb("right", jambX),
    rail("head", openingHeight + memberWidth / 2, -memberWidth / 2),
  ];
  const attachments: AssemblyAttachmentDraft[] = [
    {
      id: "head-left",
      source: ["head", "left-seat"],
      target: ["left-jamb", "top-seat"],
    },
    {
      id: "head-right",
      source: ["head", "right-seat"],
      target: ["right-jamb", "top-seat"],
    },
  ];
  if (sill) {
    parts.push(rail("sill", -memberWidth / 2, memberWidth / 2));
    attachments.push(
      {
        id: "sill-left",
        source: ["sill", "left-seat"],
        target: ["left-jamb", "bottom-seat"],
      },
      {
        id: "sill-right",
        source: ["sill", "right-seat"],
        target: ["right-jamb", "bottom-seat"],
      },
    );
  }
  return {
    label: "Opening frame",
    sockets: [
      socket("opening-base", [0, 0, 0]),
      socket("opening-top", [0, openingHeight, 0]),
      socket("opening-left", [-halfWidth, halfHeight, 0]),
      socket("opening-right", [halfWidth, halfHeight, 0]),
    ],
    parts,
    attachments,
  };
}

function buildShaftAndSleeve({
  shaftRadius,
  shaftLength,
  sleeveLength,
  wallThickness,
  radialClearance,
  insertionDepth,
}: z.output<typeof shaftAndSleeve>["parameters"]): AssemblyDraft {
  const entryY = sleeveLength / 2;
  const tipY = entryY - insertionDepth;
  const boreRadius = shaftRadius + radialClearance;
  return {
    label: "Shaft and sleeve",
    sockets: [
      socket("sleeve-mount", [0, -entryY, 0]),
      socket("shaft-end", [0, tipY + shaftLength, 0]),
    ],
    parts: [
      {
        key: "sleeve",
        label: "Sleeve",
        color: "#586779",
        position: [0, 0, 0],
        sockets: [
          socket("bore-mouth", [0, entryY, 0]),
          socket("bore-exit", [0, -entryY, 0]),
        ],
        recipe: recipe(
          "sleeve-wall",
          cylinder("sleeve-stock", boreRadius + wallThickness, sleeveLength),
          cylinder("through-bore", boreRadius, sleeveLength + 0.02),
          {
            id: "sleeve-wall",
            kind: "boolean",
            operation: "subtract",
            operands: ["sleeve-stock", "through-bore"],
          },
        ),
      },
      {
        key: "shaft",
        label: "Shaft",
        color: "#bb9361",
        position: [0, tipY + shaftLength / 2, 0],
        sockets: [
          socket("tip", [0, -shaftLength / 2, 0]),
          socket("outer-end", [0, shaftLength / 2, 0]),
        ],
        recipe: recipe(
          "shaft-stock",
          cylinder("shaft-stock", shaftRadius, shaftLength),
        ),
      },
    ],
    attachments: [
      {
        id: "shaft-insertion",
        source: ["shaft", "tip"],
        target: ["sleeve", "bore-mouth"],
        offset: [0, -insertionDepth, 0],
      },
    ],
  };
}

function arcPoint(radius: number, angle: number, height: number): Vec3 {
  if (angle === 0) return [radius, height, 0];
  return [radius * Math.cos(angle), height, -radius * Math.sin(angle)];
}

function buildCurvedRailing({
  radius,
  sweepDegrees,
  height,
  railRadius,
  postRadius,
  sections,
}: z.output<typeof curvedRailing>["parameters"]): AssemblyDraft {
  const sectionDegrees = sweepDegrees / sections;
  const sectionAngle = (sectionDegrees * Math.PI) / 180;
  const halfSectionAngle = sectionAngle / 2;
  const sectionProfile = Array.from(
    { length: 16 },
    (_, index): [number, number] => {
      const angle = (index * Math.PI) / 8;
      return [
        radius + railRadius * Math.cos(angle),
        railRadius * Math.sin(angle),
      ];
    },
  );
  // Revolve from +X toward -Z, then put the rail's pivot at its midpoint.
  const railRecipe = recipe(
    "centered-rail",
    {
      id: "rail-sector",
      kind: "revolve",
      profile: sectionProfile,
      segments: 32,
      sweepDegrees: sectionDegrees,
    },
    {
      id: "centered-rail",
      kind: "transform",
      input: "rail-sector",
      position: [-radius, 0, 0],
      rotation: [0, -halfSectionAngle, 0],
      scale: [1, 1, 1],
    },
  );
  const postRecipe = recipe(
    "post-stock",
    cylinder("post-stock", postRadius, height),
  );
  const posts = Array.from(
    { length: sections + 1 },
    (_, index): AssemblyPartDraft => ({
      key: `post-${index + 1}`,
      label: `Post ${index + 1}`,
      color: "#647477",
      position: arcPoint(radius, index * sectionAngle, height / 2),
      sockets: [
        socket("foot", [0, -height / 2, 0]),
        socket("rail-seat", [0, height / 2, 0]),
      ],
      recipe: postRecipe,
    }),
  );
  const [endX, , endZ] = arcPoint(radius, halfSectionAngle, 0);
  const rails = Array.from(
    { length: sections },
    (_, index): AssemblyPartDraft => {
      const midpoint = (index + 0.5) * sectionAngle;
      return {
        key: `rail-${index + 1}`,
        label: `Rail section ${index + 1}`,
        color: "#43565c",
        position: arcPoint(radius, midpoint, height),
        rotation: [0, midpoint, 0],
        sockets: [
          socket("start", [endX - radius, 0, -endZ]),
          socket("end", [endX - radius, 0, endZ]),
        ],
        recipe: railRecipe,
      };
    },
  );
  return {
    label: "Curved railing",
    sockets: [
      socket("start", arcPoint(radius, 0, height)),
      socket("end", arcPoint(radius, sections * sectionAngle, height)),
    ],
    parts: [...posts, ...rails],
    attachments: rails.flatMap(({ key }, index): AssemblyAttachmentDraft[] => [
      {
        id: `${key}-start`,
        source: [key, "start"],
        target: [posts[index].key, "rail-seat"],
      },
      {
        id: `${key}-end`,
        source: [key, "end"],
        target: [posts[index + 1].key, "rail-seat"],
      },
    ]),
  };
}

export function buildAssemblyTemplate(
  spec: ParametricAssemblySpec,
): AssemblyDraft {
  switch (spec.template) {
    case "opening-frame":
      return buildOpeningFrame(spec.parameters);
    case "shaft-and-sleeve":
      return buildShaftAndSleeve(spec.parameters);
    case "curved-railing":
      return buildCurvedRailing(spec.parameters);
  }
}
