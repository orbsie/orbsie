import type { BrowserModelNode } from "./browser-modeling";
import type { BrowserModelMaterial } from "./browser-modeling-materials";
import type { NamedSurfaceAssignment } from "./surface-materials";

type Vec3 = [number, number, number];
type Profile = [number, number][];
type FinishRole = "body" | "trim" | "signal";
type Finish = Omit<BrowserModelMaterial, "id"> & {
  surface?: NamedSurfaceAssignment;
};

export const modelKitStyles = ["lantern-lock", "sunbaked-relay"] as const;
export const modelKitLandmarkKinds = [
  "lockhouse",
  "spillway-arch",
  "valve-beacon",
] as const;
export const modelKitDressingKinds = ["bollard", "tile-marker"] as const;
type ModelKitStyle = (typeof modelKitStyles)[number];
type ModelKitShape = (
  typeof modelKitLandmarkKinds | typeof modelKitDressingKinds
)[number];

const finishes: Record<ModelKitStyle, Record<FinishRole, Finish>> = {
  "lantern-lock": {
    body: {
      color: "#39575f",
      roughness: 0.79,
      metalness: 0.03,
      surface: { id: "split-slate", repeatMeters: 0.65 },
    },
    trim: {
      color: "#ac6c41",
      roughness: 0.37,
      metalness: 0.77,
      surface: { id: "hammered-copper", repeatMeters: 0.35 },
    },
    signal: { color: "#ffdb96", roughness: 0.22, metalness: 0.04 },
  },
  "sunbaked-relay": {
    body: {
      color: "#b98454",
      roughness: 0.86,
      metalness: 0.01,
      surface: { id: "cream-travertine", repeatMeters: 0.65 },
    },
    trim: {
      color: "#235d68",
      roughness: 0.29,
      metalness: 0.15,
      surface: { id: "jade-crackle-glaze", repeatMeters: 0.35 },
    },
    signal: { color: "#eaf3e1", roughness: 0.25, metalness: 0.06 },
  },
};

type KitRegion = { input: string; slot: string; finish: FinishRole };
type KitShape = {
  label: string;
  // The local envelope includes overhangs and rotates with the pattern.
  bounds: { min: Vec3; max: Vec3 };
  contacts: { name: string; position: Vec3 }[];
  nodes: BrowserModelNode[];
  regions: KitRegion[];
};

function at(
  input: string,
  position: Vec3,
  rotation: Vec3 = [0, 0, 0],
): BrowserModelNode {
  return {
    id: `${input}-placement`,
    kind: "transform",
    input,
    position,
    rotation,
    scale: [1, 1, 1],
  };
}

function lathe(id: string, profile: Profile, segments = 24): BrowserModelNode {
  return { id, kind: "revolve", profile, segments };
}

const shapes: Record<ModelKitShape, KitShape> = {
  lockhouse: {
    label: "Stepped lockhouse",
    bounds: { min: [-0.56, 0, -0.56], max: [0.56, 2.65, 0.56] },
    contacts: [{ name: "floor-contact", position: [0, 0, 0] }],
    nodes: [
      lathe(
        "tower-profile",
        [
          [0, 0],
          [0.56, 0],
          [0.56, 0.12],
          [0.48, 0.2],
          [0.37, 1.36],
          [0.4, 1.43],
          [0.49, 1.49],
          [0.49, 1.62],
          [0, 1.62],
        ],
        12,
      ),
      {
        id: "lens-barrel",
        kind: "cylinder",
        axis: "y",
        radius: 0.38,
        depth: 0.47,
        segments: 24,
      },
      at("lens-barrel", [0, 1.82, 0]),
      lathe(
        "spire-profile",
        [
          [0, 2.01],
          [0.46, 2.01],
          [0.56, 2.06],
          [0.52, 2.15],
          [0.3, 2.25],
          [0.13, 2.47],
          [0.09, 2.58],
          [0, 2.65],
        ],
        12,
      ),
    ],
    regions: [
      { input: "tower-profile", slot: "tower-masonry", finish: "body" },
      {
        input: "lens-barrel-placement",
        slot: "lantern-lens",
        finish: "signal",
      },
      { input: "spire-profile", slot: "spire-cap", finish: "trim" },
    ],
  },
  "spillway-arch": {
    label: "Spillway arch",
    bounds: { min: [-0.96, 0, -0.32], max: [0.96, 1.72, 0.32] },
    contacts: [
      { name: "left-foot", position: [-0.8, 0, 0] },
      { name: "right-foot", position: [0.8, 0, 0] },
    ],
    nodes: [
      {
        id: "arch-stock",
        kind: "extrude",
        depth: 0.58,
        profile: [
          [-0.96, 0],
          [0.96, 0],
          [0.96, 0.16],
          [0.87, 0.24],
          [0.87, 1.08],
          [0.72, 1.34],
          [0.46, 1.54],
          [0.25, 1.64],
          [-0.25, 1.64],
          [-0.46, 1.54],
          [-0.72, 1.34],
          [-0.87, 1.08],
          [-0.87, 0.24],
          [-0.96, 0.16],
        ],
      },
      {
        id: "spillway-opening",
        kind: "extrude",
        depth: 0.74,
        profile: [
          [-0.59, -0.12],
          [0.59, -0.12],
          [0.59, 0.86],
          [0.55, 1.04],
          [0.43, 1.19],
          [0.23, 1.29],
          [0, 1.33],
          [-0.23, 1.29],
          [-0.43, 1.19],
          [-0.55, 1.04],
          [-0.59, 0.86],
        ],
      },
      {
        id: "pier-and-vault",
        kind: "boolean",
        operation: "subtract",
        operands: ["arch-stock", "spillway-opening"],
      },
      {
        id: "crown-clasp",
        kind: "extrude",
        depth: 0.64,
        profile: [
          [-0.13, 1.37],
          [0.13, 1.37],
          [0.24, 1.63],
          [0.17, 1.72],
          [-0.17, 1.72],
          [-0.24, 1.63],
        ],
      },
    ],
    regions: [
      { input: "pier-and-vault", slot: "arch-masonry", finish: "body" },
      { input: "crown-clasp", slot: "keystone-inlay", finish: "trim" },
    ],
  },
  "valve-beacon": {
    label: "Valve beacon",
    bounds: { min: [-0.54, 0, -0.36], max: [0.54, 1.71, 0.42] },
    contacts: [{ name: "floor-contact", position: [0, 0, 0] }],
    nodes: [
      lathe("valve-stand-profile", [
        [0, 0],
        [0.36, 0],
        [0.36, 0.09],
        [0.3, 0.17],
        [0.19, 0.23],
        [0.15, 0.88],
        [0.17, 1.03],
        [0, 1.03],
      ]),
      {
        id: "rim-stock",
        kind: "cylinder",
        radius: 0.54,
        depth: 0.14,
        axis: "z",
        segments: 24,
      },
      {
        id: "rim-bore",
        kind: "cylinder",
        radius: 0.435,
        depth: 0.22,
        axis: "z",
        segments: 24,
      },
      {
        id: "valve-rim",
        kind: "boolean",
        operation: "subtract",
        operands: ["rim-stock", "rim-bore"],
      },
      { id: "spoke", kind: "box", size: [1.02, 0.075, 0.1] },
      at("spoke", [0, 0, 0], [0, 0, Math.PI / 2]),
      {
        id: "axle-boss",
        kind: "cylinder",
        radius: 0.18,
        depth: 0.44,
        axis: "z",
        segments: 16,
      },
      {
        id: "handwheel",
        kind: "boolean",
        operation: "union",
        operands: ["valve-rim", "spoke", "spoke-placement", "axle-boss"],
      },
      at("handwheel", [0, 1.17, 0.2]),
    ],
    regions: [
      { input: "valve-stand-profile", slot: "stand-masonry", finish: "body" },
      { input: "handwheel-placement", slot: "metal-handwheel", finish: "trim" },
    ],
  },
  bollard: {
    label: "Mooring bollard",
    bounds: { min: [-0.16, 0, -0.16], max: [0.16, 0.38, 0.16] },
    contacts: [{ name: "floor-contact", position: [0, 0, 0] }],
    nodes: [
      lathe(
        "bollard-profile",
        [
          [0, 0],
          [0.16, 0],
          [0.16, 0.055],
          [0.1, 0.09],
          [0.075, 0.27],
          [0.13, 0.3],
          [0.12, 0.36],
          [0.095, 0.38],
          [0, 0.38],
        ],
        12,
      ),
    ],
    regions: [
      { input: "bollard-profile", slot: "bollard-finish", finish: "trim" },
    ],
  },
  "tile-marker": {
    label: "Inset direction tile",
    bounds: { min: [-0.19, 0, -0.22], max: [0.19, 0.036, 0.18] },
    contacts: [{ name: "floor-contact", position: [0, 0, 0] }],
    nodes: [
      {
        id: "direction-outline",
        kind: "extrude",
        depth: 0.036,
        profile: [
          [-0.09, -0.18],
          [0.09, -0.18],
          [0.09, -0.04],
          [0.19, -0.04],
          [0, 0.22],
          [-0.19, -0.04],
          [-0.09, -0.04],
        ],
      },
      at("direction-outline", [0, 0.018, 0], [-Math.PI / 2, 0, 0]),
    ],
    regions: [
      {
        input: "direction-outline-placement",
        slot: "tile-finish",
        finish: "trim",
      },
    ],
  },
};

export function modelKitShape(kind: ModelKitShape, style: ModelKitStyle) {
  const shape = shapes[kind];
  const materials: BrowserModelNode[] = [];
  const surfaceSlots: { slot: string; surface: NamedSurfaceAssignment }[] = [];
  for (const { input, slot, finish } of shape.regions) {
    const { surface, ...material } = finishes[style][finish];
    materials.push({ id: slot, kind: "material", input, ...material });
    if (surface) surfaceSlots.push({ slot, surface });
  }

  const slots = shape.regions.map(({ slot }) => slot);
  const nodes = [...shape.nodes, ...materials];
  const output = slots.length === 1 ? slots[0] : "assembled-landmark";
  if (slots.length > 1) {
    nodes.push({
      id: output,
      kind: "boolean",
      operation: "union",
      operands: slots,
    });
  }
  return {
    label: shape.label,
    bounds: shape.bounds,
    contacts: shape.contacts,
    nodes,
    output,
    surfaceSlots,
    color: finishes[style][shape.regions[0].finish].color,
  };
}
