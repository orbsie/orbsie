import { Euler, Quaternion, Vector3 } from "three";
import type { z } from "zod";
import { findCatalogAsset, type CatalogAsset } from "./asset-catalog";
import { isAssetId } from "./asset-playback-catalog";
import {
  catalogSceneKitBindings,
  getCatalogSceneKit,
  type CatalogSceneKit,
  type CatalogSceneKitAsset,
} from "./catalog-scene-kits";
import {
  gameVerificationPlanSchema,
  type GameVerificationPlan,
} from "./game-verification-plan";
import {
  compileInteractionPrefab,
  sceneGameplayVerificationPlans,
  type InteractionPrefab,
} from "./interaction-prefabs";
import {
  applyOperation,
  projectSchema,
  type partSchema,
  type Entity,
  type Project,
} from "./protocol";

type Vec3 = [number, number, number];
type Part = z.infer<typeof partSchema>;
type Environment = Project["environment"];
type Camera = NonNullable<NonNullable<Environment["artDirection"]>["camera"]>;
type RoleOptions = {
  yaw?: number;
  up?: Vec3;
  clip?: string;
  solid?: boolean;
  /** Patrol points use the model's existing pivot as their origin. */
  pivot?: boolean;
  attachment?: Entity["attachment"];
};
type Recipe = {
  spawn: Vec3;
  sky: string;
  ground: string;
  water: string;
  horizon: string;
  ambient: number;
  key: string;
  intensity: number;
  camera: Camera;
  instructions: string;
  controller?: NonNullable<Project["game"]>["controller"];
  compose: (scene: StarterBuilder) => void;
};
type SolveAsset = (id: string) => CatalogAsset | undefined;

export interface CatalogSceneKitStarter {
  project: Project;
  assetPins: readonly CatalogSceneKitAsset[];
  roleEntities: Readonly<Record<string, string>>;
  verification: readonly GameVerificationPlan[];
  layout: {
    spawn: Vec3;
    controller?: NonNullable<Project["game"]>["controller"];
    placements: readonly {
      role: string;
      position: Vec3;
      scale: Vec3;
      rotation?: Vec3;
    }[];
  };
}

const up = new Vector3(0, 1, 0);
const quarter = Math.PI / 2;
const unit: Vec3 = [1, 1, 1];
const origin: Vec3 = [0, 0, 0];

function box(position: Vec3, scale: Vec3, color: string): Part {
  return { shape: "box", position, scale, color };
}

function sphere(position: Vec3, scale: Vec3, color: string): Part {
  return { shape: "sphere", position, scale, color };
}

function branch(from: Vec3, to: Vec3, radius: number, color: string): Part {
  return { shape: "segment", from, to, radius, color };
}

function radial(x: number, z: number, radius = 5) {
  const normal = new Vector3(
    x,
    Math.sqrt(radius ** 2 - x ** 2 - z ** 2),
    z,
  ).normalize();
  return {
    point: normal.clone().multiplyScalar(radius).toArray(),
    normal: normal.toArray(),
  };
}

function plainPlan(cases: GameVerificationPlan["cases"]): GameVerificationPlan {
  return gameVerificationPlanSchema.parse({ version: 1, cases });
}

function passagePlan(trigger: string, door: string, open: Vec3, closed: Vec3) {
  return plainPlan([
    {
      id: "release-door",
      segments: [{ frames: 2, held: [], click: trigger }],
      checks: [
        { type: "input-response" },
        {
          type: "entity-moved",
          entityId: door,
          minMeters: 1,
          inputDependent: true,
        },
        { type: "entity-position", entityId: door, position: open },
      ],
    },
    {
      id: "close-door",
      segments: [
        { frames: 2, held: [], click: trigger },
        { frames: 2, held: [], click: trigger },
      ],
      checks: [
        { type: "entity-position", entityId: door, position: closed },
        { type: "restart" },
      ],
    },
  ]);
}

function pickupPlan(target: string, frames = 90) {
  // The standalone movement basis is angled 0.5 radians. Alternating these
  // segment lengths keeps net motion along the authored northbound aisle.
  const route = Array.from({ length: Math.ceil(frames / 16) }, () => [
    { frames: 6, held: ["up"] as const },
    { frames: 10, held: ["up", "right"] as const },
  ]).flat();
  return plainPlan([
    {
      id: "reach-pickup",
      segments: route.map(({ frames, held }) => ({ frames, held: [...held] })),
      checks: [
        { type: "collect-after-input", entityId: target },
        { type: "score", comparison: "eq", value: 1 },
        { type: "restart" },
      ],
    },
  ]);
}

function patrolPlan(target: string, minMeters: number) {
  return plainPlan([
    {
      id: "watch-patrol",
      segments: [
        { frames: 180, held: [] },
        { frames: 60, held: [] },
      ],
      checks: [
        { type: "entity-moved", entityId: target, minMeters },
        { type: "restart" },
      ],
    },
  ]);
}

class StarterBuilder {
  readonly entities: Entity[] = [];
  readonly pins = new Map<string, CatalogSceneKitAsset>();
  readonly roles: Record<string, string> = {};
  readonly prefabRoles: Record<string, string> = {};
  readonly extraPrefabs: InteractionPrefab[] = [];
  readonly checks: GameVerificationPlan[] = [];
  prefabOrigin: Vec3 = [...origin];

  constructor(
    readonly kit: CatalogSceneKit,
    private readonly resolve: SolveAsset,
  ) {}

  role(
    roleId: string,
    foot: Vec3,
    fit: number | Vec3,
    options: RoleOptions = {},
    id = roleId,
  ) {
    const role = this.kit.roles.find(({ id }) => id === roleId);
    if (!role || role.source !== "catalog")
      throw Error(`Unknown catalog role ${roleId}.`);
    const asset = this.resolve(role.asset.id);
    if (!asset && !role.required) return;
    if (
      !asset ||
      asset.sha256 !== role.asset.sha256 ||
      asset.id !== role.asset.id ||
      !isAssetId(asset.id)
    )
      throw Error(
        `The pinned model for ${this.kit.id}/${roleId} is unavailable.`,
      );

    const { min, max, size } = asset.bounds;
    if (size.some((axis) => !Number.isFinite(axis) || axis <= 0))
      throw Error(
        `The model for ${this.kit.id}/${roleId} needs three measured dimensions.`,
      );
    const factors =
      typeof fit === "number"
        ? unit.map(() => fit / size[1])
        : fit.map((length, axis) => length / size[axis]);
    const scale = factors as Vec3;
    const tilt = new Quaternion()
      .setFromUnitVectors(up, options.up ? new Vector3(...options.up) : up)
      .multiply(new Quaternion().setFromAxisAngle(up, options.yaw ?? 0));
    const rotation = new Euler()
      .setFromQuaternion(tilt)
      .toArray()
      .slice(0, 3) as Vec3;
    const offset = options.pivot
      ? new Vector3()
      : new Vector3(
          ((min[0] + max[0]) / 2) * scale[0],
          min[1] * scale[1],
          ((min[2] + max[2]) / 2) * scale[2],
        ).applyQuaternion(tilt);
    const animationClip =
      options.clip &&
      asset.runtimeProfile?.clips.find(
        ({ name }) => name.toLowerCase() === options.clip?.toLowerCase(),
      )?.id;
    if (options.clip && !animationClip)
      throw Error(
        `The pinned source clip ${options.clip} is unavailable for ${asset.id}.`,
      );
    this.pins.set(asset.id, role.asset);
    if (id === roleId) this.roles[roleId] = id;
    this.entities.push({
      id,
      label: asset.label,
      position: new Vector3(...foot).sub(offset).toArray(),
      rotation,
      scale,
      color: "#ffffff",
      stage: "ready",
      geometry: {
        kind: "asset",
        assetId: asset.id,
        detail: "refined",
        ...(animationClip && { animationClip }),
      },
      ...(options.solid && { behavior: { type: "solid" } }),
      ...(options.attachment && { attachment: options.attachment }),
    });
  }

  authored(
    id: string,
    label: string,
    position: Vec3,
    parts: Part[],
    solid = false,
  ) {
    if (
      this.kit.roles.some(
        (role) => role.id === id && role.source === "authored",
      )
    )
      this.roles[id] = id;
    this.entities.push({
      id,
      label,
      position,
      scale: [...unit],
      color: parts[0].color,
      stage: "ready",
      geometry: { kind: "custom", detail: "refined", parts },
      ...(solid && { behavior: { type: "solid" } }),
    });
  }

  floor(
    id: string,
    label: string,
    center: Vec3,
    dimensions: Vec3,
    color: string,
  ) {
    const [width, thickness, depth] = dimensions;
    const bodyHeight = thickness / 0.545;
    if (
      this.kit.roles.some(
        (role) => role.id === id && role.source === "authored",
      )
    )
      this.roles[id] = id;
    this.entities.push({
      id,
      label,
      position: [
        center[0],
        center[1] + thickness / 2 - bodyHeight * 0.52,
        center[2],
      ],
      scale: [width, bodyHeight, depth],
      color,
      stage: "ready",
      geometry: { kind: "platform", detail: "refined", tint: color },
    });
  }

  switch(
    id: string,
    label: string,
    foot: Vec3,
    color: string,
    rotation?: Vec3,
  ) {
    this.authored(id, label, foot, [
      box([0, 0.34, 0], [0.35, 0.68, 0.31], "#453e48"),
      box([0, 0.69, 0], [0.37, 0.16, 0.34], color),
      box([0, 0.79, 0], [0.19, 0.075, 0.17], "#ffe4a3"),
    ]);
    if (rotation) this.entities[this.entities.length - 1].rotation = rotation;
  }

  lamp(role: string, localGlass: Vec3, color: string) {
    const { position, scale, rotation } = this.entities.find(
      ({ id }) => id === role,
    )!;
    const point = new Vector3(...localGlass)
      .multiply(new Vector3(...scale))
      .applyEuler(new Euler(...(rotation ?? origin)))
      .add(new Vector3(...position))
      .toArray();
    const id = role + "-light";
    this.authored(id, "Lamp glass", point, [
      sphere([...origin], [0.065, 0.084, 0.065], color),
    ]);
    this.prefabRoles[role] = id;
  }
}

const recipes: Readonly<Record<string, Recipe>> = {
  "lantern-planet": {
    spawn: [0, 4.55, 2.07],
    sky: "#141f39",
    ground: "#538b72",
    water: "#34556e",
    horizon: "#2e3651",
    ambient: 0.45,
    key: "#98ace5",
    intensity: 0.48,
    camera: "showcase",
    instructions:
      "Walk around the lantern planet. Click the garden switch to light the flowers.",
    compose(s) {
      s.authored(
        "planet",
        "Mint garden planet",
        [...origin],
        [sphere([...origin], [5, 5, 5], "#427361")],
      );
      const keeper = radial(-1.2, -0.8);
      s.role("keeper", keeper.point, 1.38, { up: keeper.normal, clip: "walk" });
      s.role("lantern", [-0.2714, -0.221, 0.03044685], 0.2405, {
        pivot: true,
        attachment: { parentEntityId: "keeper", nodeId: "node-6" },
      });
      const lamp = radial(1.34, -0.28);
      s.role("postlamp", lamp.point, 2.32, { up: lamp.normal });
      s.lamp("postlamp", [0, 2.03, 1], "#ffcb77");
      const control = radial(1.1, 1.58);
      s.switch(
        "switch",
        "Garden light switch",
        control.point,
        "#bc8363",
        new Euler()
          .setFromQuaternion(
            new Quaternion().setFromUnitVectors(
              up,
              new Vector3(...control.normal),
            ),
          )
          .toArray()
          .slice(0, 3) as Vec3,
      );
      for (const [index, x, z] of [
        [0, 0.22, 0.85],
        [1, -0.28, 0.1],
        [2, 0.04, -0.65],
        [3, -0.57, -1.28],
        [4, 0.65, -1.22],
      ]) {
        const spot = radial(x, z);
        s.role(
          "flowers",
          spot.point,
          0.42,
          { up: spot.normal },
          index === 0 ? "flowers" : `flowers-${index}`,
        );
      }
      const fox = radial(-2.7, 1.07);
      s.role("fox", fox.point, 1, { up: fox.normal, yaw: quarter });
      s.extraPrefabs.push({
        version: 1,
        id: "gardenworld",
        kind: "planet-surface",
        targetId: "planet",
        radius: 5,
      });
    },
  },
  "forest-lookout": {
    spawn: [0.19, 1.6, 4.36],
    sky: "#d6ece5",
    ground: "#425f57",
    water: "#4e8c85",
    horizon: "#a5c6b2",
    ambient: 1.06,
    key: "#fff1d1",
    intensity: 1.85,
    camera: "overview",
    instructions:
      "Follow the bridge to the blue trail flag. Restart to collect it again.",
    compose(s) {
      s.role("shelves", [0, -0.18, 3.35], [4.25, 1.33, 4.25]);
      s.role(
        "shelves",
        [0, -0.18, -3.35],
        [4.25, 1.33, 4.25],
        {},
        "shelves-north",
      );
      s.role("bridge", [0, 0.84, 0], [2.61, 0.64, 1.45], { yaw: quarter });
      s.floor(
        "bridge-deck",
        "Continuous wooden bridge deck",
        [0, 1.095, 0],
        [1.15, 0.11, 2.53],
        "#926344",
      );
      s.floor(
        "southern-shelf-deck",
        "Southern grassy footpath",
        [0, 1.116, 3.35],
        [4.2, 0.08, 4.2],
        "#638770",
      );
      s.floor(
        "northern-shelf-deck",
        "Northern grassy footpath",
        [0, 1.116, -3.35],
        [4.2, 0.08, 4.2],
        "#638770",
      );
      s.role("lookout", [-1.26, 1.15, -4.11], 0.66);
      s.role("flag", [0.19, 1.16, -3.56], 0.85);
      s.role("explorer", [-0.21, 1.16, 3.73], 1.0, { clip: "walk" });
      const fox = s.entities.find(({ id }) => id === "explorer")!;
      s.extraPrefabs.push({
        version: 1,
        id: "forestfox",
        kind: "patrol",
        targetId: fox.id,
        points: [fox.position, [fox.position[0], fox.position[1], -2.42]],
        duration: 8,
      });
      for (const [index, x, z, height] of [
        [0, -1.5, 4.38, 2.4],
        [1, 1.65, 4.8, 2.65],
        [2, -1.8, -3.0, 2.7],
        [3, 1.65, -4.7, 2.9],
      ])
        s.role(
          "trees",
          [x, 1.15, z],
          height,
          {},
          index === 0 ? "trees" : `trees-${index}`,
        );
      s.checks.push(pickupPlan("flag", 150));
    },
  },
  "village-farm": {
    spawn: [0, 0.45, 3.7],
    sky: "#e5e9c9",
    ground: "#799460",
    water: "#79b5ab",
    horizon: "#d7b98b",
    ambient: 1.1,
    key: "#ffe1aa",
    intensity: 1.82,
    camera: "showcase",
    instructions:
      "Walk along the mill path and harvest the pumpkin at the field gate.",
    compose(s) {
      for (const [i, z] of [3.75, 2.5, 1.25, 0, -1.25, -2.5].entries())
        s.role(
          "path",
          [0, 0.006, z],
          [1.35, 0.045, 1.25],
          {},
          i === 0 ? "path" : `path-${i}`,
        );
      s.role("farmer", [-1.06, 0.03, 2.48], 1.22, { yaw: quarter });
      s.role("pumpkin", [0, 0.07, 0.13], 0.43);
      for (const [i, x, z] of [
        [0, -1.9, 1.8],
        [1, -2.28, 0.85],
        [2, -1.54, 0.8],
        [3, -2.13, -0.02],
        [4, -1.45, -0.05],
      ])
        s.role("pumpkin", [x, 0.07, z], 0.29 + i * 0.012, {}, `crop-${i}`);
      s.authored(
        "field-rows",
        "Terracotta growing beds",
        [-1.95, 0.04, 0.92],
        [
          box([-0.38, 0, 0], [0.52, 0.085, 2.9], "#8d5d48"),
          box([0.38, 0, 0], [0.55, 0.085, 2.9], "#a37152"),
        ],
      );
      s.authored(
        "mill-stream",
        "Mill stream",
        [-3.27, 0.021, -0.7],
        [box([...origin], [1.08, 0.07, 7], "#528e91")],
      );
      s.authored(
        "mill-wall",
        "Stone mill and roof",
        [-4.63, 0, -2.5],
        [
          box([0, 1.1, 0], [1.65, 2.2, 2.55], "#b39773"),
          box([0, 2.26, 0], [1.92, 0.28, 2.85], "#93594c"),
        ],
      );
      s.role("millwheel", [-3.49, 0.14, -2.5], 1.72);
      s.role("cow", [2.9, 0.025, -1.43], 1.07, { yaw: -quarter });
      s.role("fence", [2.95, 0.025, -2.7], [2.75, 0.51, 0.14]);
      s.role(
        "fence",
        [4.31, 0.025, -1.35],
        [2.7, 0.51, 0.14],
        { yaw: quarter },
        "fence-east",
      );
      s.role(
        "fence",
        [3.71, 0.025, 0.05],
        [1.12, 0.51, 0.14],
        {},
        "fence-short",
      );
      s.checks.push(pickupPlan("pumpkin", 100));
    },
  },
  "cozy-diner": {
    spawn: [0, 0.47, 3.55],
    sky: "#efece0",
    ground: "#514a52",
    water: "#bbb4ac",
    horizon: "#dfbd99",
    ambient: 1.13,
    key: "#ffdfb4",
    intensity: 1.62,
    camera: "showcase",
    instructions:
      "Follow the cooking aisle to the pickup end of the serving counter.",
    compose(s) {
      for (const [i, x, z] of [
        [0, -1.55, 1.52],
        [1, 1.55, 1.52],
        [2, -1.55, -1.52],
        [3, 1.55, -1.52],
      ])
        s.role(
          "tile",
          [x, -0.16, z],
          [3.1, 0.18, 3.04],
          {},
          i === 0 ? "tile" : `tile-${i}`,
        );
      s.floor(
        "diner-floor",
        "Continuous kitchen floor",
        [0, -0.182, 0],
        [6.18, 0.36, 6.05],
        "#3f5c5a",
      );
      s.role("pass", [0.08, 0.02, -1.95], 2.6, { yaw: Math.PI });
      s.role("server", [-1.53, 0.02, 0.22], 1.14, { yaw: quarter });
      s.role("stove", [-2.27, 0.02, -0.73], 0.86, { yaw: quarter });
      s.role("fridge", [2.31, 0.02, -1.62], 1.82, { yaw: -quarter });
      s.role("meal", [0, 0.42, 0.33], 0.34);
      s.authored(
        "pickup-stand",
        "Low pickup stand",
        [0, 0.02, 0.33],
        [
          box([0, 0.18, 0], [0.66, 0.36, 0.62], "#b86d52"),
          box([0, 0.38, 0], [0.74, 0.075, 0.67], "#d89561"),
        ],
      );
      s.authored(
        "pass-posts",
        "Service window posts",
        [0.08, 0.02, -1.95],
        [
          box([-1.12, 0.5, 0], [0.24, 1, 0.27], "#376c69"),
          box([1.12, 0.5, 0], [0.24, 1, 0.27], "#376c69"),
        ],
      );
      s.checks.push(pickupPlan("meal", 100));
    },
  },
  "haunted-ruins": {
    spawn: [0, 0.45, 3.65],
    sky: "#303149",
    ground: "#62626f",
    water: "#434d63",
    horizon: "#605676",
    ambient: 0.5,
    key: "#bdaed3",
    intensity: 0.69,
    camera: "showcase",
    instructions:
      "Walk through the arch and click the stone lever to light the ruins.",
    compose(s) {
      s.role("mage", [-1.65, 0.012, 2.22], 1.39, { yaw: quarter });
      s.role("arch", [0, 0.012, 0.0], 3.19);
      for (const [i, z] of [2.75, 1.12, -0.52, -2.15].entries())
        s.role(
          "paving",
          [0, 0.012, z],
          [1.38, 0.095, 1.58],
          {},
          i === 0 ? "paving" : `paving-${i}`,
        );
      s.role("crypt", [-2.38, 0.02, -4.11], 3.05, { yaw: 0.28 });
      s.role("lamp", [2.05, 0.015, -1.58], 2.33);
      s.lamp("lamp", [0, 2.03, 1], "#ffc074");
      s.switch("lever", "Carved lantern lever", [1.42, 0.01, 1.5], "#a67974");
    },
  },
  "cave-expedition": {
    spawn: [0, 0.45, 3.17],
    sky: "#544753",
    ground: "#896657",
    water: "#453c4c",
    horizon: "#997560",
    ambient: 0.66,
    key: "#edcda1",
    intensity: 1.17,
    camera: "low-angle",
    instructions:
      "Click the cave control to raise the shutter, then walk through the arch.",
    compose(s) {
      s.role("scout", [-0.74, 0.04, 4.84], 1.4, { yaw: -quarter });
      s.role("arch", [0, 0, 0], 3.58);
      s.role("corridor", [0, 0, 2.82], [3.54, 2.45, 3.4], { yaw: quarter });
      s.role("chamber", [0.6, 0.0, -4.64], [8.25, 2.21, 7.1]);
      s.floor(
        "cave-footing",
        "Continuous rock floor",
        [0, -0.14, -0.74],
        [3.28, 0.3, 11.94],
        "#9b7465",
      );
      s.authored(
        "cave-west-jamb",
        "Western gate wall",
        [-1.43, 0.86, 0],
        [box([...origin], [0.63, 1.72, 0.83], "#8c6050")],
        true,
      );
      s.authored(
        "cave-east-jamb",
        "Eastern gate wall",
        [1.43, 0.86, 0],
        [box([...origin], [0.63, 1.72, 0.83], "#855b4d")],
        true,
      );
      s.authored(
        "shutter",
        "Copper mine shutter",
        [0, 1.25, 0],
        [
          box([0, 0, 0], [2.24, 2.46, 0.17], "#946348"),
          box([0, -0.92, 0.12], [2.26, 0.11, 0.12], "#c89469"),
          box([0, 0.94, 0.12], [2.26, 0.11, 0.12], "#c89469"),
          ...[-0.71, 0, 0.71].map((x) =>
            box([x, 0, 0.13], [0.08, 2.29, 0.12], "#bd8b65"),
          ),
        ],
      );
      s.switch("control", "Mine gate control", [1.1, 0.018, 4.76], "#d1985b");
      s.checks.push(passagePlan("control", "shutter", [0, 4, 0], [0, 1.25, 0]));
    },
  },
  "lunar-outpost": {
    spawn: [0, 0.45, 4.5],
    sky: "#342e50",
    ground: "#b0aeb9",
    water: "#4b4966",
    horizon: "#a192b9",
    ambient: 0.85,
    key: "#dbe5fa",
    intensity: 1.6,
    camera: "showcase",
    instructions:
      "Press the airlock control and walk up the ramp through the habitat gate.",
    compose(s) {
      s.role("astronaut", [-1.42, 0.035, 3.22], 1.1);
      s.role("gate", [0, 0.13, 0], 2.9);
      s.role("terrain", [0, 0.005, 2.59], [1.78, 0.14, 2.16], { yaw: Math.PI });
      s.entities.push({
        id: "landing-slope",
        label: "Sloped landing approach",
        position: [0, 0.007, 2.64],
        rotation: [0, Math.PI, 0],
        scale: [1.72, 0.132, 2.15],
        color: "#b9abb5",
        stage: "ready",
        geometry: { kind: "ramp", detail: "refined" },
        behavior: { type: "solid" },
      });
      s.floor(
        "landing-apron",
        "Raised landing apron",
        [0, 0.04, -0.44],
        [4.82, 0.19, 4.02],
        "#a399ac",
      );
      s.role("rover", [2.42, 0.03, 2.22], 0.8, { yaw: -quarter });
      s.authored(
        "door",
        "Amber airlock panel",
        [0, 1, 0],
        [
          box([0, 0, 0], [1.65, 1.74, 0.18], "#dca05e"),
          box([0, 0.38, 0.108], [1.4, 0.13, 0.04], "#f9c874"),
          box([0, -0.4, 0.108], [1.4, 0.11, 0.04], "#93635f"),
        ],
      );
      s.switch(
        "control",
        "Airlock control button",
        [-1.35, 0.05, 1.62],
        "#637dc3",
      );
      s.checks.push(passagePlan("control", "door", [3, 1, 0], [0, 1, 0]));
    },
  },
  "city-rail": {
    spawn: [1.95, 0.86, 3.5],
    sky: "#cfdae6",
    ground: "#6b7380",
    water: "#8ca5b4",
    horizon: "#a3adb9",
    ambient: 1.12,
    key: "#fff4db",
    intensity: 1.58,
    camera: "overview",
    instructions:
      "Stay on the raised platform and watch the tram run between both ends.",
    compose(s) {
      for (let z = -6; z <= 6; z++)
        s.role(
          "track",
          [0, 0.002, z],
          [1, 0.15, 1],
          {},
          z === 0 ? "track" : `track-${z + 6}`,
        );
      s.prefabOrigin = [0, 0.15, 0];
      s.role("train", [0, 0.15, -5], 1.92, { pivot: true });
      s.floor(
        "platform",
        "Raised station platform",
        [1.99, 0.21, 0.03],
        [2.3, 0.42, 10.92],
        "#a1a6ae",
      );
      s.authored(
        "painted-edge",
        "Yellow station edge",
        [0.91, 0.426, 0.03],
        [box([...origin], [0.14, 0.017, 10.8], "#e3ac56")],
      );
      s.role("rider", [1.96, 0.43, 2.21], 1.19, { yaw: -quarter });
      s.role("terminal", [3.54, 0.04, -2.56], 1.85, { yaw: -quarter });
      s.checks.push(patrolPlan("train", 3));
    },
  },
  "factory-workshop": {
    spawn: [0, 0.46, 3.09],
    sky: "#687189",
    ground: "#353d52",
    water: "#4c6172",
    horizon: "#8a99ad",
    ambient: 0.58,
    key: "#bccbe5",
    intensity: 1.09,
    camera: "showcase",
    instructions:
      "Stand in the safety area and press the workshop button to switch the beacon.",
    compose(s) {
      s.floor(
        "floor",
        "Workshop floor",
        [0, -0.112, 0],
        [6.9, 0.28, 5.66],
        "#4e596f",
      );
      s.authored(
        "standing-zone",
        "Painted standing zone",
        [0, 0.035, 1.24],
        [
          box([-1.14, 0, 0], [0.07, 0.01, 1.9], "#d89848"),
          box([1.14, 0, 0], [0.07, 0.01, 1.9], "#d89848"),
          box([0, 0, 0.94], [2.28, 0.01, 0.07], "#d89848"),
        ],
      );
      s.role("operator", [-0.8, 0.035, 1.52], 1.12);
      s.role("machine", [-0.5, 0.034, -0.83], 1.55);
      s.authored(
        "rack",
        "Boxed workshop rack",
        [-2.31, 0.03, -0.98],
        [
          box([0, 0.5, 0], [1.05, 1.0, 0.82], "#5b6071"),
          box([0.22, 1.15, 0], [0.45, 0.34, 0.53], "#bf8665"),
          box([-0.25, 1.19, -0.08], [0.44, 0.42, 0.52], "#827f94"),
        ],
      );
      s.role("gear", [1.08, 0.065, -0.86], 0.18);
      s.role("beacon", [2.09, 0.03, -0.44], 1.35);
      s.lamp("beacon", [0, 1.1, 0], "#ffb26c");
      s.switch(
        "panel",
        "Workshop safety button",
        [1.95, 0.032, 1.0],
        "#da8755",
      );
    },
  },
  "underwater-garden": {
    spawn: [0, 0.44, 4.32],
    sky: "#367589",
    ground: "#a39980",
    water: "#337b87",
    horizon: "#49929c",
    ambient: 1.02,
    key: "#b7f3e8",
    intensity: 1.27,
    camera: "overview",
    instructions:
      "Watch the blue tang swim around the reef from the sandy perimeter.",
    compose(s) {
      s.floor(
        "sand",
        "Shallow sandy seabed",
        [0, -0.25, 0],
        [10.6, 0.52, 8.06],
        "#bfad91",
      );
      s.authored(
        "reef",
        "Branching coral mound",
        [0, 0.02, -0.18],
        [
          sphere([0, 0.13, 0], [1.1, 0.32, 0.76], "#567b75"),
          sphere([-0.55, 0.18, -0.28], [0.62, 0.33, 0.51], "#658882"),
          branch([-0.28, 0.28, -0.12], [-0.44, 1.04, 0.05], 0.13, "#d28f6f"),
          branch([-0.4, 0.68, 0], [-0.77, 1.06, 0.24], 0.089, "#db9d81"),
          branch([-0.39, 0.72, 0], [-0.08, 1.16, -0.13], 0.081, "#e5aa91"),
          branch([0.45, 0.19, 0.22], [0.6, 0.84, 0.31], 0.12, "#c0707b"),
          branch([0.55, 0.55, 0.28], [0.9, 0.87, 0.41], 0.087, "#d3848a"),
          branch([0.58, 0.73, 0.3], [0.49, 1.03, 0.14], 0.082, "#dd9d94"),
        ],
      );
      s.role("fish", [-3, 1.4, 0], 0.96, {
        pivot: true,
        yaw: quarter,
        clip: "walk",
      });
      s.role("whale", [3.12, 2.46, -3.6], 1.26, { yaw: -quarter });
      for (const [index, x, z, height] of [
        [0, -1.23, 0.74, 0.52],
        [1, 1.16, 0.67, 0.63],
        [2, -0.91, -1.12, 0.68],
        [3, 0.86, -1.0, 0.58],
        [4, 1.43, 1.28, 0.44],
      ])
        s.role(
          "plant",
          [x, 0.04, z],
          height,
          {},
          index === 0 ? "plant" : `plant-${index}`,
        );
      s.checks.push(patrolPlan("fish", 2));
    },
  },
  "harbor-lantern": {
    spawn: [1.38, 0.93, 3.25],
    sky: "#657984",
    ground: "#536e74",
    water: "#426b7a",
    horizon: "#bb9b86",
    ambient: 0.51,
    key: "#f3c6ab",
    intensity: 0.96,
    camera: "showcase",
    instructions:
      "Stay on the wharf. Click the dock switch to light the handoff point.",
    compose(s) {
      s.authored(
        "harbor-water",
        "Quiet harbor water",
        [-1.96, 0.02, -0.25],
        [box([...origin], [10.35, 0.09, 13.2], "#416d7b")],
      );
      for (const [index, z] of [2.58, 0.27, -2.04].entries())
        s.role(
          "wharf",
          [1.53, 0.02, z],
          [2.28, 0.75, 2.31],
          {},
          index === 0 ? "wharf" : `wharf-${index}`,
        );
      s.floor(
        "wharf-deck",
        "Continuous timber wharf",
        [1.53, 0.4, 0.27],
        [2.04, 0.19, 6.9],
        "#9a7159",
      );
      s.role("courier", [1.95, 0.5, 1.93], 1.33, { yaw: -quarter });
      s.role("ship", [-2.44, 0.04, -0.67], 4.66);
      s.role("tower", [1.13, 0.13, -5.61], 3.61, { yaw: quarter });
      s.switch("switch", "Dock lantern switch", [2.12, 0.5, -0.75], "#b58257");
      s.authored(
        "lantern-hanger",
        "Timber lantern hanger",
        [2.36, 0.49, -2.02],
        [
          box([0, 0.95, 0], [0.11, 1.9, 0.11], "#634d54"),
          box([-0.48, 1.91, 0], [1.02, 0.095, 0.12], "#634d54"),
        ],
      );
      s.role("lamp", [1.45, 1.62, -2.02], 0.77);
      s.lamp("lamp", [0, -0.97, 0], "#ffd48a");
    },
  },
  "arcade-maze": {
    spawn: [0, 0.44, 4],
    sky: "#6c7392",
    ground: "#404860",
    water: "#54516a",
    horizon: "#8a82a0",
    ambient: 0.93,
    key: "#fbdbac",
    intensity: 1.32,
    camera: "overview",
    controller: {
      type: "grid",
      cellSize: 1,
      stepSeconds: 0.14,
      repeat: "hold",
    },
    instructions:
      "Find the gold star through the hedge maze. Restart to reset the score.",
    compose(s) {
      s.floor(
        "floor",
        "Arcade maze floor",
        [0, -0.16, -0.1],
        [9.2, 0.34, 10.2],
        "#626880",
      );
      s.role("player", [1.32, 0.02, 4.01], 1.14, { yaw: -quarter });
      s.role("cabinet", [-1.4, 0.02, 4.08], 1.39, { yaw: 0.3 });
      s.role("star", [-2, 0.22, -3], 0.54);
      const spans: [Vec3, number, number][] = [
        [[-3.5, 0.02, -0.37], 7.0, quarter],
        [[3.5, 0.02, -0.37], 7.0, quarter],
        [[0, 0.02, -4.0], 7.28, 0],
        [[0.74, 0.02, 0.18], 2.89, 0],
        [[2.05, 0.02, 0.84], 1.6, quarter],
        [[0.57, 0.02, -1.45], 1.99, quarter],
        [[-2.75, 0.02, 1.57], 1.71, 0],
      ];
      for (const [i, [point, length, yaw]] of spans.entries())
        s.role(
          "walls",
          point,
          [length, 0.77, 0.38],
          { yaw, solid: true },
          i === 0 ? "walls" : `wall-${i}`,
        );
      s.role("corner", [3.09, 0.02, 3.14], [0.74, 0.74, 0.74], {
        yaw: quarter,
      });
      s.checks.push(
        plainPlan([
          {
            id: "maze-route",
            gridRoute: { targets: ["star"], settleFrames: 18 },
            checks: [
              { type: "collect-after-input", entityId: "star" },
              { type: "score", comparison: "eq", value: 1 },
              { type: "restart" },
            ],
          },
        ]),
      );
    },
  },
};

export const catalogSceneKitStarterIds: readonly string[] = Object.freeze(
  Object.keys(recipes),
);

/** Assemble an opt-in starter using only records from the caller's verified catalog. */
export function createCatalogSceneKitStarter(
  kitId: string,
  resolveAsset: SolveAsset = findCatalogAsset,
): CatalogSceneKitStarter | undefined {
  const guide = getCatalogSceneKit(kitId);
  const recipe = Object.hasOwn(recipes, kitId) ? recipes[kitId] : undefined;
  if (!guide || !recipe) return;
  const scene = new StarterBuilder(guide, resolveAsset);
  recipe.compose(scene);
  for (const role of guide.roles) {
    if ((role.source === "authored" || role.required) && !scene.roles[role.id])
      throw Error(`Missing starter role ${kitId}/${role.id}.`);
  }
  if (
    scene.entities.length > 25 ||
    scene.pins.size > 8 ||
    new Set(scene.entities.map(({ id }) => id)).size !== scene.entities.length
  )
    throw Error(`Starter ${kitId} exceeds its entity or asset budget.`);
  const [primary, secondary, accent] = guide.palette;
  let project = projectSchema.parse({
    version: 1,
    id: `catalog-starter-${kitId}`,
    title: guide.label,
    seed: catalogSceneKitStarterIds.indexOf(kitId) + 113,
    revision: 0,
    entities: scene.entities,
    environment: {
      sky: recipe.sky,
      ground: recipe.ground,
      water: recipe.water,
      artDirection: {
        palette: { primary, secondary, accent },
        camera: recipe.camera,
        lighting: {
          keyColor: recipe.key,
          keyIntensity: recipe.intensity,
          ambient: recipe.ambient,
          horizon: recipe.horizon,
        },
      },
    },
    game: {
      spawn: recipe.spawn,
      controller: recipe.controller,
      instructions: recipe.instructions,
    },
    messages: [],
  });
  let cursor = {
    runId: `compose-${kitId}`,
    sequence: 0,
    seen: new Set<string>(),
  };
  const prefabs = [
    ...catalogSceneKitBindings(
      guide,
      { ...scene.roles, ...scene.prefabRoles },
      scene.prefabOrigin,
    ),
    ...scene.extraPrefabs,
  ];
  for (const prefab of prefabs) {
    const { commands } = compileInteractionPrefab(prefab, project);
    for (const command of commands) {
      const sequence = cursor.sequence + 1;
      ({ project, cursor } = applyOperation(
        project,
        {
          version: 1,
          projectId: project.id,
          runId: cursor.runId,
          sequence,
          operationId: `starter-step-${sequence}`,
          baseRevision: project.revision,
          command,
        },
        cursor,
      ));
    }
  }
  const entities = new Map(
    project.entities.map((entity) => [entity.id, entity]),
  );
  return {
    project,
    assetPins: [...scene.pins.values()],
    roleEntities: scene.roles,
    verification: sceneGameplayVerificationPlans(project, scene.checks),
    layout: {
      spawn: recipe.spawn,
      controller: project.game?.controller,
      placements: Object.entries(scene.roles).map(([role, id]) => {
        const { position, scale, rotation } = entities.get(id)!;
        return { role, position, scale, ...(rotation && { rotation }) };
      }),
    },
  };
}
