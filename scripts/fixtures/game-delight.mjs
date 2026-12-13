// This fixture authors an original Lantern Lattice maze. The franchise-shaped
// input checks routing only. No franchise assets, topology or characters ship.
import {
  figureId,
  gameCommands,
  ghostId,
  modelCommands,
  pellets,
  wallId,
} from "./model-to-game.mjs";

export { figureId, ghostId, pellets, spawn } from "./model-to-game.mjs";
export const barePrompt = "build pacman in 3d";
export const modelPrompt = "model a maze-chase courier figurine, no gameplay";
export const instructions =
  "Collect three signal lights. Use arrows or WASD, and avoid the Amber Watcher to the west.";
export const winKeys = ["ArrowUp", "ArrowRight", "ArrowRight"];
export const lossKey = "ArrowLeft";

export const figurineRecords = modelCommands;

const coreIds = [
  "lattice",
  "lattice-r0-c0",
  "lattice-r1-c0",
  "lattice-r1-c6",
  wallId,
  "lattice-r4-c1",
  ghostId,
  ...pellets.map(({ id }) => id),
];
export const detailIds = [
  "lattice-kit-tower",
  "lattice-kit-arch",
  "lattice-kit-valve",
  "lattice-kit-post",
  "lattice-kit-marker",
];
const checkpoint = (stepId) => ({
  type: "authoring_step",
  version: 1,
  stepId,
});
const ready = (id, targets) => ({ id, kind: "ready-entities", targets });
const baseGame = gameCommands.find(({ type }) => type === "set_game");
const game = { ...baseGame, game: { ...baseGame.game, instructions } };

export const plan = {
  ...gameCommands[0],
  design: {
    purpose: "An original canal maze chase, the Lantern Lattice.",
    controls: ["Arrow keys or WASD move one tile"],
    objective: "Collect three signal lights and avoid the Amber Watcher.",
  },
  requirements: [
    ready("core-geometry", coreIds.slice(1)),
    gameCommands[0].requirements[1],
    ready("landmarks", detailIds),
  ],
  steps: [
    {
      id: "playable-core",
      summary: "Build a playable Lantern Lattice maze",
      targets: coreIds,
      dependsOn: [],
      requirements: ["core-geometry", "maze-chase"],
    },
    {
      id: "canal-landmarks",
      summary: "Add the canal landmarks",
      targets: detailIds,
      dependsOn: ["playable-core"],
      requirements: ["landmarks"],
    },
  ],
};

export const beforeCore = [
  plan,
  ...gameCommands.filter(
    ({ type }) =>
      type !== "authoring_plan" &&
      type !== "set_transform" &&
      type !== "set_behavior" &&
      type !== "set_game" &&
      type !== "commit_revision",
  ),
];
const pickupIds = new Set(pellets.map(({ id }) => id));
export const finishCore = [
  ...modelCommands.filter((record) =>
    pickupIds.has(record.entity?.id ?? record.id),
  ),
  ...gameCommands.filter(({ type }) =>
    ["set_transform", "set_behavior"].includes(type),
  ),
  game,
  checkpoint("playable-core"),
];

export const kitCommand = {
  type: "build_model_kit",
  kit: {
    version: 1,
    id: "lattice-kit",
    style: "lantern-lock",
    dressing: "normal",
    landmarks: [
      { id: "tower", kind: "lockhouse", position: [-4.9, 0, -2.6] },
      { id: "arch", kind: "spillway-arch", position: [1.5, 0, -4.7] },
      { id: "valve", kind: "valve-beacon", position: [4.7, 0, -1.25] },
    ],
    dressingSites: [
      { id: "post", kind: "bollard", position: [-4.7, 0, 1.0] },
      { id: "marker", kind: "tile-marker", position: [4.6, 0, 0.2] },
    ],
    protectedAreas: [{ center: [0, -0.75], size: [7.5, 4.8], clearance: 0.2 }],
  },
};

const direction = {
  type: "set_environment",
  artDirection: {
    camera: "overview",
    lighting: { keyColor: "#ffe5b0", ambient: 1.05, horizon: "#38496a" },
    feedback: {
      score: { color: "#8bebc4", tone: "chime" },
      win: { color: "#ffdba7", tone: "success" },
      loss: { color: "#ee8046", tone: "warning" },
    },
  },
};

export const detailRecords = [
  kitCommand,
  direction,
  checkpoint("canal-landmarks"),
];

export const baselineDetailRecords = detailIds
  .flatMap((id, index) => {
    const { position } = [
      ...kitCommand.kit.landmarks,
      ...kitCommand.kit.dressingSites,
    ][index];
    return [
      {
        type: "reserve_entity",
        entity: {
          id,
          label: [
            "Lockhouse",
            "Spillway Arch",
            "Valve Beacon",
            "Bollard",
            "Route Tile",
          ][index],
          position,
          color: "#9a744d",
        },
      },
      {
        type: "set_geometry",
        id,
        geometry: {
          kind: "custom",
          detail: "refined",
          parts: [
            {
              shape: index === 0 ? "box" : "cylinder",
              position: [0, 0.3, 0],
              scale: [0.5, 0.6, 0.5],
              color: "#9a744d",
            },
          ],
        },
      },
    ];
  })
  .concat(direction, checkpoint("canal-landmarks"));

export const closure = {
  type: "commit_revision",
  message: "Lantern Lattice is a playable original canal maze chase.",
};

export const selectionPrompt =
  "On the selected piece, change its label to Lattice Courier.";
export const renamedFigure = "Lattice Courier";
export const figurineEdit = [
  { type: "set_label", id: figureId, label: renamedFigure },
  { type: "commit_revision", message: "Renamed the selected figurine." },
];

export const truncatedDetail = JSON.stringify({
  type: "reserve_entity",
  entity: {
    id: "partial-prop",
    label: "Unfinished Prop",
    position: [4.9, 0, 1.4],
    color: "#c79b6a",
  },
}).slice(0, -4);

export const compactPrompt =
  "Build a playable canal gate game. Collect a pass, open the gate, reach the ferry, and restart.";
export const compactIds = {
  pass: "ferry-r1-c3",
  gate: "ferry-r2-c4",
  exit: "ferry-r2-c7",
};
export const compactSpawn = [1, 0.42, 2];

const signalProof = {
  version: 1,
  cases: [
    {
      id: "pass-opens-crossing",
      gridRoute: { targets: [compactIds.pass, compactIds.exit] },
      checks: [
        { type: "input-response" },
        {
          type: "grid-blocker",
          entityId: compactIds.gate,
          targetId: compactIds.exit,
        },
        { type: "collect-after-input", entityId: compactIds.pass },
        { type: "score", comparison: "eq", value: 1 },
        { type: "outcome", outcome: "won" },
        { type: "input-dependent-win", neutralFrames: 90 },
        { type: "restart-replay" },
      ],
    },
  ],
};
const compactTargets = Object.values(compactIds);
const compactTiles = [
  ["#", "Indigo wall", "solid", 1.2, "#3b4b77", { merge: true }],
  ["K", "Stamped ferry pass", "collect", 0.4, "#e8b968", { footprint: 0.45 }],
  ["G", "Brass canal gate", "solid", 1.2, "#ba7554", {}],
  ["E", "Ferry platform", "portal", 0.6, "#6ec8ad", { footprint: 0.55 }],
];

export const compactRecords = [
  {
    type: "authoring_plan",
    version: 1,
    intent: "game",
    design: {
      purpose: "Reach the ferry by opening a canal gate with a collected pass.",
    },
    requirements: [
      ready("ferry-layout", compactTargets),
      {
        id: "ferry-loop",
        kind: "gameplay",
        summary: "Take a pass and cross the gate to reach the ferry.",
        verification: signalProof,
      },
    ],
    steps: [
      {
        id: "ferry-crossing",
        summary: "Build the playable ferry crossing",
        targets: compactTargets,
        dependsOn: [],
        requirements: ["ferry-layout", "ferry-loop"],
      },
    ],
  },
  {
    type: "build_grid_layout",
    id: "ferry",
    label: "Ferry crossing",
    rows: ["#########", "#..K#...#", "#...G..E#", "#...#...#", "#########"],
    origin: [0, 0, 0],
    cellSize: 1,
    tiles: compactTiles.map(([key, label, behavior, height, color, extra]) => ({
      key,
      label,
      behavior,
      shape: "box",
      height,
      color,
      ...extra,
    })),
  },
  {
    type: "build_game_system",
    recipe: {
      id: "ferry",
      instructions:
        "Collect the stamped pass before crossing the brass gate to the ferry.",
      spawn: compactSpawn,
      controller: {
        type: "grid",
        cellSize: 1,
        stepSeconds: 0.15,
        repeat: "press",
      },
      signals: [{ type: "collect", id: "pass", entityId: compactIds.pass }],
      blockers: [{ id: "gate", entityId: compactIds.gate, requires: ["pass"] }],
      exit: { entityId: compactIds.exit, requires: ["pass"] },
    },
  },
  {
    type: "set_environment",
    artDirection: {
      feedback: {
        gateOpen: {
          tone: "chime",
          color: "#e8b968",
          binding: { kind: "hidden", entityId: compactIds.gate },
        },
      },
    },
  },
  { type: "commit_revision", message: "The gate circuit is complete." },
];
