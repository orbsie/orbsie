/**
 * Synthetic detail-bench fixtures, built deterministically from code and from
 * entities copied out of recorded corpus worlds.
 *
 *   kind-gallery  every built-in kind, every custom part shape, three
 *                 multi-part characters (courier, drummer, gull) and astra's
 *                 15-box wall grid.
 *   stress-96     96 ready entities on a 12 x 8 grid, for residency.
 */

const BUILTIN_KINDS = [
  ["tree", "#6ead60"],
  ["mushroom", "#e0735a"],
  ["platform", "#b8a27a"],
  ["arch", "#c9b48a"],
  ["crystal", "#7fd6f0"],
  ["pond", "#59bdbb"],
  ["flower", "#f2a7c4"],
  ["rock", "#9a958c"],
];

const PART_SHAPES = {
  box: { shape: "box", position: [0, 0.5, 0], scale: [1, 1, 1], color: "#c98f5c" },
  sphere: { shape: "sphere", position: [0, 0.5, 0], scale: [1, 1, 1], color: "#e3c15a" },
  cone: { shape: "cone", position: [0, 0.6, 0], scale: [1, 1.2, 1], color: "#d0745a" },
  cylinder: { shape: "cylinder", position: [0, 0.5, 0], scale: [0.8, 1, 0.8], color: "#7a9cc6" },
  torus: { shape: "torus", position: [0, 0.6, 0], scale: [1, 1, 1], rotation: [1.5708, 0, 0], color: "#b07ad0" },
  segment: { shape: "segment", from: [-0.4, 0.15, 0], to: [0.4, 1.1, 0], radius: 0.16, color: "#5fae8a" },
  lathe: {
    shape: "lathe",
    position: [0, 0, 0],
    scale: [1, 1, 1],
    color: "#d9b27c",
    profile: [
      [0, 0],
      [0.45, 0],
      [0.5, 0.15],
      [0.3, 0.45],
      [0.38, 0.85],
      [0.2, 1.1],
      [0, 1.15],
    ],
  },
};

const CHARACTERS = [
  ["courier", "courier"],
  ["clockwork-theatre", "drummer"],
  ["tidepool", "gull"],
];

const ready = (entity) => ({ stage: "ready", ...entity });

function copyEntity(projects, world, id) {
  const project = projects.get(world);
  const entity = project?.entities.find((e) => e.id === id);
  if (!entity) throw Error(`Synthetic fixture: ${world} has no entity ${id}.`);
  return structuredClone(entity);
}

function kindGallery(projects) {
  const entities = [];
  BUILTIN_KINDS.forEach(([kind, color], index) => {
    entities.push(
      ready({
        id: `kg-${kind}`,
        label: `Built-in ${kind}`,
        position: [-14 + index * 4, 0, -8],
        scale: [1, 1, 1],
        color,
        geometry: { kind, detail: "refined" },
        behavior: { type: kind === "crystal" ? "collect" : "static" },
      }),
    );
  });
  entities.push(
    ready({
      id: "kg-ramp",
      label: "Built-in ramp",
      position: [18, 0, -8],
      scale: [2, 1, 3],
      color: "#b8a27a",
      geometry: { kind: "ramp", detail: "refined" },
      behavior: { type: "static" },
    }),
  );
  Object.entries(PART_SHAPES).forEach(([shape, part], index) => {
    entities.push(
      ready({
        id: `kg-part-${shape}`,
        label: `Custom ${shape} part`,
        position: [-12 + index * 4, 0, -3],
        scale: [1, 1, 1],
        color: part.color,
        geometry: { kind: "custom", parts: [part], detail: "refined" },
        behavior: { type: "static" },
      }),
    );
  });
  let materialIndex;
  CHARACTERS.forEach(([world, id], index) => {
    const entity = copyEntity(projects, world, id);
    delete entity.parentId;
    entity.id = `kg-character-${id}`;
    entity.position = [-6 + index * 6, 0, 2];
    entity.behavior = { type: "static" };
    entities.push(ready(entity));
    const surfaces = projects.get(world).surfaceMaterialIndex;
    if (surfaces && (entity.surface || entity.surfaceSlots)) materialIndex = surfaces;
  });
  const astra = projects.get("astra");
  const group = structuredClone(astra.groups.find((g) => g.id === "courier"));
  group.id = "kg-astra-wall";
  group.position = [-4, 0, 6];
  const walls = astra.entities
    .filter((e) => /^courier-r\d+-c\d+$/.test(e.id))
    .map((e) => ({ ...structuredClone(e), parentId: group.id }));
  if (walls.length !== 15) throw Error("Synthetic fixture: astra wall grid changed.");
  entities.push(...walls);
  const environment = structuredClone(projects.get("courier").environment);
  return {
    version: 1,
    id: "detail-bench-kind-gallery",
    title: "Detail bench kind gallery",
    seed: 42,
    revision: 1,
    entities,
    groups: [group],
    environment,
    ...(materialIndex ? { surfaceMaterialIndex: materialIndex } : {}),
    messages: [],
  };
}

function stress96(projects) {
  const astra = projects.get("astra");
  const gear = astra.entities.find((e) => e.id === "decorative-gear");
  const key = astra.entities.find((e) => e.id === "key");
  const makers = [
    (i) => ({ geometry: { kind: "tree", detail: "refined" }, color: "#6ead60", label: `Tree ${i}` }),
    (i) => ({ geometry: { kind: "rock", detail: "refined" }, color: "#9a958c", label: `Rock ${i}` }),
    (i) => ({ geometry: { kind: "crystal", detail: "refined" }, color: "#7fd6f0", label: `Crystal ${i}`, behavior: { type: "collect" } }),
    (i) => ({ geometry: { kind: "flower", detail: "refined" }, color: "#f2a7c4", label: `Flower ${i}` }),
    (i) => ({
      geometry: {
        kind: "custom",
        detail: "refined",
        parts: [
          { shape: "cylinder", position: [0, 0.35, 0], scale: [0.5, 0.7, 0.5], color: "#8a6a4a" },
          { shape: "sphere", position: [0, 0.95, 0], scale: [1, 0.7, 1], color: "#6ead60" },
        ],
      },
      color: "#6ead60",
      label: `Shrub ${i}`,
    }),
    (i) => {
      const source = Math.floor(i / makers.length) % 2 ? gear : key;
      return {
        geometry: structuredClone(source.geometry),
        color: source.color,
        label: `${source.label} ${i}`,
      };
    },
  ];
  const entities = [];
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 12; col++) {
      const index = row * 12 + col;
      const made = makers[index % makers.length](index);
      entities.push(
        ready({
          id: `stress-${String(index).padStart(2, "0")}`,
          position: [-16.5 + col * 3, 0, -10.5 + row * 3],
          scale: [1, 1, 1],
          behavior: { type: "static" },
          ...made,
        }),
      );
    }
  return {
    version: 1,
    id: "detail-bench-stress-96",
    title: "Detail bench stress 96",
    seed: 42,
    revision: 1,
    entities,
    environment: { sky: "#dceee9", ground: "#91b977", water: "#59bdbb" },
    messages: [],
  };
}

export function buildSyntheticFixtures(projects) {
  return [
    { name: "kind-gallery", project: kindGallery(projects) },
    { name: "stress-96", project: stress96(projects) },
  ];
}
