export const fixtureId = "cinderline-relay-v1";
export const title = "Cinderline Relay";
export const prompt =
  "Build Cinderline Relay, a two-level keyboard game. In a dry clay kiln under an amber sky, pick up a red ceramic impeller worth four points to unlock the freight lift. The lift takes me to a blue, waterlit tidal pump cavern. Put a larger brushed-steel version of the same three-blade impeller beside the pump, using the same editable mesh. After the lift, let me reach a service checkpoint. Keep my ceramic impeller and score when I reload there. Installing the impeller in the pump uses one item and gives six points. End the campaign at ten points, and make the downloaded game playable to the same ending offline.";

export const recipe = {
  version: 1,
  revision: 0,
  output: "impeller",
  nodes: [
    {
      id: "hub",
      kind: "cylinder",
      radius: 0.22,
      depth: 0.28,
      axis: "y",
      segments: 20,
    },
    { id: "blade", kind: "box", size: [0.46, 0.12, 0.18] },
    ...[0, 1, 2].map((n) => {
      const angle = (n * 2 * Math.PI) / 3;
      return {
        id: "blade-" + n,
        kind: "transform",
        input: "blade",
        position: [0.38 * Math.cos(angle), 0, -0.38 * Math.sin(angle)],
        rotation: [0, angle, 0],
        scale: [1, 1, 1],
      };
    }),
    {
      id: "impeller",
      kind: "boolean",
      operation: "union",
      operands: ["hub", "blade-0", "blade-1", "blade-2"],
    },
  ],
};

export const plan = {
  version: 1,
  startLevelId: "kiln",
  levels: [
    {
      id: "kiln",
      label: "Clay Kiln",
      controller: "grid",
      entry: "Enter at the clay kiln landing.",
      objectives: [
        {
          id: "lift",
          description:
            "Collect the ceramic impeller and take it to the freight lift.",
        },
      ],
      dependsOn: [],
      sharedAssetIds: ["impeller"],
    },
    {
      id: "cavern",
      label: "Tidal Pump Cavern",
      controller: "grid",
      entry: "Step off the freight lift near the service checkpoint.",
      objectives: [
        {
          id: "install",
          description:
            "Activate the service checkpoint and install the carried impeller in the pump.",
        },
      ],
      dependsOn: ["kiln"],
      sharedAssetIds: ["impeller"],
    },
  ],
  transitions: [
    {
      id: "freight-lift",
      fromLevelId: "kiln",
      toLevelId: "cavern",
      gate: "The player must hold the ceramic impeller.",
    },
  ],
  finishLevelIds: ["cavern"],
  carry: { score: true, moduleIds: ["pack"] },
  sharedAssets: [
    {
      id: "impeller",
      label: "Three-blade impeller",
      description:
        "One editable mesh for the kiln pickup and steel pump display.",
      priority: "hero",
      source: "editable",
    },
  ],
};

export const spawns = {
  kiln: [0, 0.45, 0],
  cavern: [-3.2, 0.45, -1.6],
  checkpoint: [-1.6, 0.45, -1.6],
};
export const finishes = { kiln: "freight-lift", cavern: "tidal-pump" };
export const surfaceIds = {
  kiln: "burnt-clay-hexagons",
  cavern: "brushed-nickel-sheet",
};
export const trimColor = { kiln: "#b33b29", cavern: "#a9bbc3" };

const controller = {
  type: "grid",
  cellSize: 1.6,
  stepSeconds: 0.18,
  repeat: "press",
};
const pack = {
  type: "inventory",
  id: "pack",
  version: 1,
  items: [{ id: "impeller", initial: 0, capacity: 1 }],
};
const itemCondition = (value) => ({
  operand: { type: "inventory", moduleId: "pack", itemId: "impeller" },
  comparison: "eq",
  value,
});
const checkpointCondition = {
  operand: { type: "checkpoint", moduleId: "service" },
  comparison: "eq",
  value: "service-checkpoint",
};
const itemChange = (amount) => ({
  type: "inventory_change",
  moduleId: "pack",
  itemId: "impeller",
  amount,
});
const score = (amount) => ({ type: "add_score", amount });
const box = (size, color) => ({
  kind: "custom",
  detail: "refined",
  parts: [{ shape: "box", position: [0, size[1] / 2, 0], scale: size, color }],
});
function entity(
  id,
  label,
  position,
  color,
  geometry,
  behavior = "static",
  other = {},
) {
  return {
    id,
    label,
    position,
    color,
    geometry,
    stage: "ready",
    behavior: { type: behavior },
    ...other,
  };
}

export function stage(base, levelId, metadata) {
  const entry = levelId === "kiln";
  const model = {
    kind: "generated",
    detail: "refined",
    collision: "none",
    job: { backend: "browser-manifold", recipe },
    model: metadata,
  };
  const impeller = entity(
    "impeller",
    entry ? "Ceramic impeller" : "Steel impeller",
    entry ? [0, 0.27, 1.6] : [0, 0.5, 0],
    trimColor[levelId],
    model,
    entry ? "collect" : "static",
    {
      scale: entry ? [1, 1, 1] : [1.5, 1.5, 1.5],
      materialRole: entry ? "accent" : "neutral",
      surface: { id: surfaceIds[levelId], repeatMeters: 0.75 },
    },
  );
  const entities = entry
    ? [
        impeller,
        entity(
          "freight-lift",
          "Freight lift",
          [1.6, 0, 0],
          "#da9861",
          box([0.78, 0.66, 0.92], "#da9861"),
          "portal",
        ),
        entity(
          "kiln-wall",
          "Kiln wall",
          [-1.6, 0, -1.6],
          "#a45138",
          box([1, 1.35, 2.4], "#a45138"),
          "solid",
        ),
      ]
    : [
        impeller,
        entity(
          "service-checkpoint",
          "Service checkpoint",
          [-1.6, 0, -1.6],
          "#36d4e3",
          box([0.67, 0.22, 0.67], "#36d4e3"),
          "portal",
        ),
        entity(
          "tidal-pump",
          "Tidal pump",
          [0, 0, -1.6],
          "#648b9f",
          box([0.82, 1.08, 0.85], "#648b9f"),
          "portal",
        ),
        entity(
          "cavern-wall",
          "Blue cavern wall",
          [-1.6, 0, 1.6],
          "#284d72",
          box([3.1, 1.8, 0.8], "#284d72"),
          "solid",
        ),
      ];
  const modules = entry
    ? [pack]
    : [
        pack,
        {
          type: "checkpoints",
          id: "service",
          version: 1,
          checkpoints: [{ id: "service-checkpoint", spawn: spawns.checkpoint }],
        },
      ];
  const rules = entry
    ? [
        {
          id: "grab-part",
          trigger: { type: "collect", entityId: "impeller" },
          actions: [itemChange(1), score(4)],
        },
        {
          id: "take-lift",
          trigger: { type: "collision", entityId: "freight-lift" },
          conditions: [itemCondition(1)],
          actions: [{ type: "win" }],
        },
      ]
    : [
        {
          id: "save-service-stop",
          trigger: { type: "collision", entityId: "service-checkpoint" },
          actions: [
            {
              type: "set_checkpoint",
              moduleId: "service",
              checkpointId: "service-checkpoint",
            },
          ],
        },
        {
          id: "fix-pump",
          trigger: { type: "collision", entityId: "tidal-pump" },
          conditions: [itemCondition(1), checkpointCondition],
          actions: [itemChange(-1), score(6), { type: "win" }],
        },
      ];
  const environment = entry
    ? {
        sky: "#d79e5d",
        ground: "#a96c47",
        water: "#925738",
        artDirection: { lighting: { keyColor: "#ffc17a" } },
      }
    : {
        sky: "#5a98c8",
        ground: "#31566d",
        water: "#2d8ea5",
        artDirection: { lighting: { keyColor: "#7ddce9" } },
      };
  const checks = [
    { type: "input-response" },
    ...(entry
      ? [{ type: "collect-after-input", entityId: "impeller" }]
      : [{ type: "module-state", condition: checkpointCondition }]),
    { type: "module-state", condition: itemCondition(entry ? 1 : 0) },
    { type: "score", comparison: "eq", value: entry ? 4 : 10 },
    { type: "outcome", outcome: "won" },
    { type: "restart" },
  ];
  return {
    ...(entry && { plan }),
    project: {
      version: 1,
      id: base.id,
      title,
      seed: base.seed,
      revision: base.revision + 1,
      messages: [
        {
          role: "assistant",
          text: entry ? "The clay kiln is ready." : "The tidal pump is ready.",
        },
      ],
      environment,
      entities,
      game: { controller, spawn: spawns[levelId], modules, rules },
    },
    verification: {
      version: 1,
      cases: [
        {
          id: entry ? "take-freight-lift" : "install-impeller",
          gridRoute: {
            targets: entry
              ? ["impeller", "freight-lift"]
              : ["service-checkpoint", "tidal-pump"],
          },
          checks,
        },
      ],
    },
    bakeColors: { impeller: "#ffffff" },
  };
}
