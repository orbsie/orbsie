// These commands model a response from a synthetic provider. The maze,
// figurine and watcher are original assets for this regression fixture.
export const modelPrompt = "build pacman in 3d";
export const gamePrompt = "I mean a full pacman game";
export const instructions =
  "Use arrows or WASD. Collect all three lights to win. Stay out of the Amber Watcher's western passage.";
export const figureId = "lantern-runner-figurine";
export const ghostId = "amber-watcher";
export const wallId = "lattice-r2-c3";
export const spawn = [0, 0.42, 0];
export const pellets = [
  { id: "mint-light", color: "#8bebc4", position: [0, 0.42, -1.5] },
  { id: "peach-light", color: "#ffc38a", position: [1.5, 0.42, -1.5] },
  { id: "violet-light", color: "#ca9aef", position: [3, 0.42, -1.5] },
];

function object(id, label, position, color, parts) {
  return [
    { type: "reserve_entity", entity: { id, label, position, color } },
    {
      type: "set_geometry",
      id,
      geometry: { kind: "custom", detail: "refined", parts },
    },
  ];
}
const part = (shape, position, scale, color) => ({
  shape,
  position,
  scale,
  color,
});
const commit = (message) => ({ type: "commit_revision", message });
export const modelCommit = "Lantern runner figurine and three ceramic lights.";
export const gameCommit = "The Lantern Lattice maze is ready to play.";

const originalIds = [figureId, ...pellets.map(({ id }) => id)];
export const modelCommands = [
  {
    type: "authoring_plan",
    version: 1,
    intent: "object",
    design: {
      purpose: "Display a ceramic arcade figurine with three loose lights.",
      parts: ["Lantern runner figurine", "Three ceramic lights"],
    },
    requirements: [
      { id: "sculpture", kind: "ready-entities", targets: originalIds },
    ],
    steps: [
      {
        id: "model-figure",
        summary: "Assemble the ceramic figure and three lights",
        targets: originalIds,
        dependsOn: [],
        requirements: ["sculpture"],
      },
    ],
  },
  ...object(
    figureId,
    "Lantern Runner Figurine",
    [-4.15, 0.6, 1.65],
    "#1e8178",
    [
      part("sphere", [0, 0.2, 0], [1.2, 1.1, 0.9], "#1e8178"),
      part("cylinder", [0, -0.44, 0], [1.45, 0.28, 1.13], "#273950"),
      part("box", [0, 0.38, 0.43], [0.36, 0.24, 0.16], "#ffdba7"),
      part("sphere", [0, 0.69, 0], [0.23, 0.19, 0.23], "#9feed2"),
    ],
  ),
  ...pellets.flatMap(({ id, color }, index) =>
    object(
      id,
      `Ceramic light ${index + 1}`,
      [-3.8 + index * 0.54, 0.42, 0.3],
      color,
      [part("sphere", [0, 0, 0], [0.34, 0.34, 0.34], color)],
    ),
  ),
  commit(modelCommit),
];

const mazeCommands = [
  {
    type: "build_grid_layout",
    id: "lattice",
    label: "Lantern Lattice maze",
    origin: [-3, 0, -3],
    cellSize: 1.5,
    rows: ["#######", "#.....#", "#..#..#", "#.....#", "#######"],
    tiles: [
      {
        key: "#",
        label: "Indigo maze wall",
        shape: "box",
        behavior: "solid",
        color: "#3b4b77",
        height: 0.82,
        merge: true,
      },
    ],
  },
  ...object(ghostId, "Amber Watcher", [-1.5, 0.5, 0], "#ee8046", [
    part("box", [0, 0.08, 0], [0.7, 0.63, 0.64], "#ee8046"),
    part("box", [0, 0.1, 0.34], [0.31, 0.11, 0.14], "#ffdca2"),
    part("cone", [0, -0.17, 0], [0.42, 0.32, 0.42], "#a94741"),
  ]),
];

const segment = (frames, ...held) => ({ frames, held });
const outcome = (status) => ({ type: "outcome", outcome: status });
const score = (value) => ({ type: "score", comparison: "eq", value });
export const verification = {
  version: 1,
  cases: [
    {
      id: "collect-and-return",
      segments: [
        segment(13, "up"),
        segment(2),
        segment(13, "right"),
        segment(2),
        segment(13, "right"),
      ],
      checks: [
        { type: "input-response" },
        ...pellets.map(({ id }) => ({
          type: "collect-after-input",
          entityId: id,
        })),
        score(3),
        { type: "input-dependent-win", neutralFrames: 70 },
        { type: "restart-replay" },
      ],
    },
    {
      id: "watcher-contact",
      segments: [segment(15), segment(13, "left")],
      checks: [
        { type: "entity-moved", entityId: ghostId, minMeters: 0.08 },
        outcome("lost"),
        score(0),
      ],
    },
    {
      id: "blocked-passage",
      segments: [segment(18, "right")],
      checks: [outcome("playing"), score(0)],
    },
  ],
};

const gamePlan = {
  type: "authoring_plan",
  version: 1,
  intent: "game",
  design: {
    purpose: "Convert the display into a short original maze chase.",
    controls: ["Arrow keys or WASD move one tile"],
    objective: "Collect all three ceramic lights and avoid the watcher.",
    constraints: ["Preserve the figurine and the three existing light IDs"],
  },
  requirements: [
    {
      id: "maze",
      kind: "ready-entities",
      targets: [wallId, ghostId, ...pellets.map(({ id }) => id)],
    },
    {
      id: "maze-chase",
      kind: "gameplay",
      summary: "Collect three lights and avoid the watcher.",
      verification,
    },
  ],
  steps: [
    {
      id: "make-maze-chase",
      summary: "Turn the sculpture into an editable maze chase",
      targets: [wallId, ghostId, ...pellets.map(({ id }) => id)],
      dependsOn: [],
      requirements: ["maze", "maze-chase"],
    },
  ],
};

const scoreAtLeastThree = {
  operand: { type: "score" },
  comparison: "gte",
  value: 3,
};
export const gameCommands = [
  gamePlan,
  ...mazeCommands,
  ...pellets.flatMap(({ id, position }) => [
    { type: "set_transform", id, position },
    { type: "set_behavior", id, behavior: { type: "collect" } },
  ]),
  {
    type: "set_game",
    game: {
      instructions,
      spawn,
      controller: {
        type: "grid",
        cellSize: 1.5,
        stepSeconds: 0.18,
        repeat: "press",
      },
      rules: [
        {
          id: "patrol",
          trigger: { type: "start" },
          actions: [
            {
              type: "move_path",
              entityId: ghostId,
              points: [
                [-1.5, 0.5, 0],
                [-1.5, 0.5, 0.28],
                [-1.5, 0.5, 0],
              ],
              duration: 0.85,
              loop: true,
            },
          ],
        },
        {
          id: "caught",
          trigger: { type: "collision", entityId: ghostId },
          actions: [{ type: "lose" }],
        },
        ...pellets.flatMap(({ id }) => [
          {
            id: `collect-${id}`,
            trigger: { type: "collect", entityId: id },
            actions: [{ type: "add_score", amount: 1 }],
          },
          {
            id: `finish-${id}`,
            trigger: { type: "collect", entityId: id },
            conditions: [scoreAtLeastThree],
            actions: [{ type: "win" }],
          },
        ]),
      ],
    },
  },
  commit(gameCommit),
];

// Simulate the observed provider finish class after a maze and watcher have
// streamed. No playable rule commit or verified checkpoint was emitted.
export const partialConversion = [gamePlan, ...mazeCommands];
export const outputLimitRecord = {
  error: "Fixture response exhausted its output budget.",
  failure: "output-limit",
};
export const outputLimitCopy =
  "The model reached its output limit before finishing. Your last working scene is safe.";
