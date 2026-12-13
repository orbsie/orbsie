import { execFileSync } from "node:child_process";
import { afterEach, expect, it, vi } from "vitest";
import {
  applyOperation,
  blankProject,
  type Cursor,
  type ModelCommand,
} from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";
import { referencedSurfaceMaterialIds } from "../src/lib/surface-materials";
import { DEEPSEEK_FLASH_1017_MODEL } from "../src/lib/server/free-provider-config";
import { generateCommands } from "../src/lib/server/generation";

afterEach(() => vi.unstubAllGlobals());

const box = {
  kind: "custom",
  detail: "refined",
  parts: [
    { shape: "box", position: [0, 0, 0], scale: [2, 0.5, 1], color: "#987655" },
  ],
};
const commit = { type: "commit_revision", message: "Ready." };
const object = (id: string, label: string, geometry: object = box) => [
  { type: "reserve_entity", entity: { id, label, position: [0, 2, 0] } },
  { type: "set_geometry", id, geometry },
];
const surface = (id: string, materialId: string | null, slot?: string) => ({
  type: "set_surface",
  id,
  ...(slot ? { slot } : {}),
  surface: materialId ? { id: materialId } : null,
});

type GenerationInput = Parameters<typeof generateCommands>[0];

function providerResponse(
  commands: unknown[],
  structured = false,
  finish = "stop",
) {
  const content = structured
    ? JSON.stringify({ commands })
    : commands.map((command) => JSON.stringify(command)).join("\n") + "\n";
  return new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n` +
      "data: [DONE]\n\n",
  );
}

async function relay(
  prompt: string,
  commands: unknown[],
  overrides: Partial<GenerationInput> = {},
) {
  const fetcher = vi.fn(async () =>
    providerResponse(commands, overrides.outputFormat === "json-object"),
  );
  vi.stubGlobal("fetch", fetcher);
  const stream = await generateCommands({
    provider: "openrouter",
    model: DEEPSEEK_FLASH_1017_MODEL,
    key: "test-key",
    project: blankProject(),
    signal: new AbortController().signal,
    prompt,
    ...overrides,
  });
  const records = (await new Response(stream).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(fetcher).toHaveBeenCalledOnce();
  return records;
}

function replay(
  baseline: GenerationInput["project"],
  commands: ModelCommand[],
) {
  let project = baseline;
  let cursor: Cursor = {
    runId: crypto.randomUUID(),
    sequence: 0,
    seen: new Set(),
  };
  for (const command of commands) {
    ({ project, cursor } = applyOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: cursor.runId,
        operationId: crypto.randomUUID(),
        sequence: cursor.sequence + 1,
        baseRevision: project.revision,
        command,
      },
      cursor,
    ));
  }
  return project;
}

const surfaces = (records: ModelCommand[]) =>
  records.filter(({ type }) => type === "set_surface");

it.each(["ndjson", "json-object"] as const)(
  "relays scoped finish completions before the %s commit and binds the same scene on both sides",
  async (outputFormat) => {
    const project = blankProject();
    const onComplete =
      vi.fn<
        NonNullable<NonNullable<GenerationInput["lifecycle"]>["onComplete"]>
      >();
    const records = await relay(
      "Build a deck in White Oak Grain with a rail in Satin Brass and a free-standing bracket.",
      [
        ...object("deck", "Deck"),
        ...object("rail", "Rail"),
        ...object("support", "Wrought iron bracket"),
        ...object("sign", "Sign"),
        commit,
      ],
      { project, outputFormat, lifecycle: { onComplete } },
    );
    expect(records.slice(-4)).toEqual([
      surface("deck", "white-oak-grain"),
      surface("rail", "satin-brass"),
      surface("support", "cast-iron-skin"),
      commit,
    ]);
    const editorProject = replay(project, records);
    expect(referencedSurfaceMaterialIds(editorProject.entities)).toEqual([
      "cast-iron-skin",
      "satin-brass",
      "white-oak-grain",
    ]);
    expect(onComplete).toHaveBeenCalledOnce();
    expect(onComplete.mock.calls[0][0].binding).toEqual(
      await createSceneBinding(editorProject),
    );
  },
);

it("honors both overrides and clears, and leaves existing entities unchanged on follow-ups", async () => {
  const project = blankProject();
  const first = await relay(
    "Build an oak counter, a wood drawer, and a copper stand.",
    [
      ...object("counter", "Oak counter"),
      surface("counter", "dark-walnut-planks"),
      ...object("drawer", "Wood drawer"),
      surface("drawer", null),
      ...object("stand", "Copper stand"),
      commit,
    ],
    { project },
  );
  expect(surfaces(first)).toEqual([
    surface("counter", "dark-walnut-planks"),
    surface("drawer", null),
    surface("stand", "hammered-copper"),
  ]);
  const previous = replay(project, first);
  const move = { type: "set_transform", id: "drawer", position: [1, 2, 0] };
  const second = await relay(
    "Move the wood drawer and add a nickel hook.",
    [move, ...object("hook", "Nickel hook"), commit],
    { project: previous },
  );
  expect(surfaces(second)).toEqual([surface("hook", "brushed-nickel-sheet")]);
  expect(replay(previous, second).entities.slice(0, 3)).toEqual([
    previous.entities[0],
    { ...previous.entities[1], position: move.position },
    previous.entities[2],
  ]);
});

it.each([
  "Use plain solid colors for the wooden panel and iron bracket.",
  "Make a wood panel and an iron bracket without textures.",
  "Build a wood panel and a bracket, but avoid iron.",
])("respects a request that limits finish inference: %s", async (prompt) => {
  const records = await relay(prompt, [
    ...object("panel", "Wood panel"),
    ...object("bracket", "Iron bracket"),
    commit,
  ]);
  expect(surfaces(records)).toEqual([]);
  expect(records.at(-1)).toEqual(commit);
});

it("uses named manifold slots for a multi-material object, preserving its neutral slot", async () => {
  const recipe = {
    version: 1,
    revision: 0,
    output: "assembly",
    nodes: [
      { id: "block", kind: "box", size: [1, 1, 1] },
      {
        id: "drawer",
        kind: "transform",
        input: "block",
        position: [3, 0, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      {
        id: "trim",
        kind: "transform",
        input: "block",
        position: [0, 3, 0],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
      },
      { id: "oak-body", kind: "material", input: "block", color: "#bb9050" },
      {
        id: "brass-drawer",
        kind: "material",
        input: "drawer",
        color: "#b99f22",
      },
      { id: "blue-trim", kind: "material", input: "trim", color: "#4477ff" },
      {
        id: "assembly",
        kind: "compose",
        inputs: ["oak-body", "brass-drawer", "blue-trim"],
      },
    ],
  };
  const commands = [
    {
      type: "reserve_entity",
      entity: { id: "case", label: "Oak cabinet", position: [0, 2, 0] },
    },
    {
      type: "set_geometry",
      id: "case",
      geometry: {
        kind: "generated",
        detail: "refined",
        job: { backend: "browser-manifold", recipe },
      },
    },
    commit,
  ];
  const prompt = "Create the cabinet with an oak body and a brass drawer.";
  const result = await relay(prompt, commands, {
    browserModeling: true,
    surfaceSlotEditing: true,
  });
  expect(surfaces(result), JSON.stringify(result.at(-1))).toEqual([
    surface("case", "white-oak-grain", "oak-body"),
    surface("case", "satin-brass", "brass-drawer"),
  ]);
  const noSlots = await relay(prompt, commands, { browserModeling: true });
  expect(surfaces(noSlots)).toEqual([]);
  const explicitlyCleared = await relay(
    prompt,
    [...commands.slice(0, -1), surface("case", null, "oak-body"), commit],
    { browserModeling: true, surfaceSlotEditing: true },
  );
  expect(surfaces(explicitlyCleared)).toEqual([
    surface("case", null, "oak-body"),
  ]);
});

it("finishes structural grid tiles while preserving game indicators, imports, and multicolored parts", async () => {
  const grid = {
    type: "build_grid_layout",
    id: "route",
    label: "Route",
    origin: [0, 0, 0],
    cellSize: 1,
    rows: ["PPXW"],
    tiles: [
      {
        key: "P",
        label: "Concrete path",
        color: "#999999",
        shape: "box",
        height: 0.25,
        behavior: "static",
      },
      {
        key: "X",
        label: "Brass medal",
        color: "#ffdd00",
        shape: "cylinder",
        height: 0.5,
        behavior: "collect",
      },
      {
        key: "W",
        label: "Wall",
        color: "#555555",
        shape: "box",
        height: 2,
        behavior: "solid",
      },
    ],
  };
  const imported = [
    {
      type: "reserve_entity",
      entity: { id: "canoe", label: "Wood canoe", position: [0, 0, 0] },
    },
    {
      type: "set_geometry",
      id: "canoe",
      geometry: { kind: "asset", assetId: "kenney.nature.canoe" },
    },
  ];
  const lamps = object("lights", "Steel lamps", {
    ...box,
    parts: [...box.parts, { ...box.parts[0], color: "#ff6600" }],
  });
  const setGame = {
    type: "set_game",
    game: {
      rules: [
        {
          id: "score",
          trigger: { type: "collect", entityId: "route-r0-c2" },
          actions: [
            { type: "add_score", amount: 1 },
            { type: "set_color", entityId: "buzzer", color: "#ff6600" },
          ],
        },
      ],
    },
  };
  const records = await relay(
    "Build a concrete route to a brass medal, with a color-changing bronze buzzer.",
    [
      grid,
      ...imported,
      ...lamps,
      ...object("buzzer", "Bronze buzzer"),
      setGame,
      commit,
    ],
  );
  expect(surfaces(records)).toEqual([
    surface("route-r0-c0", "smooth-concrete-screed"),
    surface("route-r0-c1", "smooth-concrete-screed"),
  ]);
  expect(replay(blankProject(), records).game?.rules[0].actions).toEqual(
    setGame.game.rules[0].actions,
  );
});

it("does not extend a full response or complete appearances after a failed commit", async () => {
  const commands = [
    ...object("desk", "Wooden desk"),
    ...Array.from({ length: 247 }, () => ({
      type: "set_transform",
      id: "desk",
      position: [0, 2, 0],
    })),
    commit,
  ];
  const full = await relay("Build a wooden desk.", commands);
  expect(full).toHaveLength(250);
  expect(surfaces(full)).toEqual([]);
  expect(full.at(-1)).toEqual(commit);
  const failed = await relay("Build a wooden desk.", [
    ...object("desk", "Wooden desk"),
    commit,
    { type: "set_label", id: "desk", label: "Desk" },
  ]);
  expect(surfaces(failed)).toEqual([]);
  expect(failed.at(-1)).toMatchObject({ failure: "parser-failure" });
});

it("finishes recognizable structural roles while preserving decorative and gameplay colors", async () => {
  const records = await relay(
    "Create a lattice tower above a plaza with a glowing blue marker.",
    [
      ...object("brace", "Lattice brace"),
      ...object("footing", "Foundation slab"),
      ...object("seat", "Bench slats"),
      ...object("marker", "Glowing blue marker"),
      ...object("form", "Accent panel"),
      commit,
    ],
  );
  expect(surfaces(records)).toEqual([
    surface("brace", "cast-iron-skin"),
    surface("footing", "smooth-concrete-screed"),
    surface("seat", "white-oak-grain"),
  ]);
});

it("applies a direct finish to the selected saved object and preserves other existing objects", async () => {
  const project = replay(blankProject(), [
    ...object("bracket", "Bracket"),
    surface("bracket", "cast-iron-skin"),
    ...object("stand", "Bronze stand"),
    commit,
  ] as ModelCommand[]);
  const results = await relay(
    "Change its finish to satin brass.",
    [{ type: "set_material", id: "bracket", color: "#aa9250" }, commit],
    { project, selected: "bracket" },
  );
  expect(surfaces(results)).toEqual([surface("bracket", "satin-brass")]);
  expect(replay(project, results).entities[1]).toEqual(project.entities[1]);

  const negative = await relay(
    "Add a satin brass rail beside it.",
    [...object("rail", "Rail"), commit],
    { project, selected: "bracket" },
  );
  expect(surfaces(negative)).toEqual([surface("rail", "satin-brass")]);
  expect(replay(project, negative).entities[0]).toEqual(project.entities[0]);

  const incidental = await relay(
    "Use oak to build a new stool next to it.",
    [...object("stool", "Stool"), commit],
    { project, selected: "bracket" },
  );
  expect(surfaces(incidental)).toEqual([surface("stool", "white-oak-grain")]);
});

it("keeps a coherent finish across a repeated grid role with more than twelve tiles", async () => {
  const records = await relay("Build a route of concrete pavers.", [
    {
      type: "build_grid_layout",
      id: "route",
      label: "Route",
      origin: [0, 0, 0],
      cellSize: 1,
      rows: ["PPPPPPPPPPPPPP"],
      tiles: [
        {
          key: "P",
          label: "Concrete paver",
          color: "#999999",
          shape: "box",
          height: 0.25,
          behavior: "static",
        },
      ],
    },
    commit,
  ]);
  expect(surfaces(records)).toEqual(
    Array.from({ length: 14 }, (_, i) =>
      surface(`route-r0-c${i}`, "smooth-concrete-screed"),
    ),
  );
  expect(records.at(-1)).toEqual(commit);
});

it("finishes uniform procedural geometry when the existing preflight proves it has no authored slots", async () => {
  execFileSync(process.execPath, ["scripts/build-modeling-worker.mjs"]);
  const opaqueBox = (slotted: boolean) => ({
    kind: "generated",
    detail: "refined",
    job: {
      backend: "browser-procedural",
      source: {
        version: 1,
        language: "quickjs",
        seed: 17,
        code: `({ version: 1, revision: 0, output: '${slotted ? "trim" : "body"}', nodes: [{ id: 'body', kind: 'box', size: [1, 1, 1] }${slotted ? ", { id: 'trim', kind: 'material', input: 'body', color: '#ff5533' }" : ""}] })`,
      },
    },
  });
  const records = await relay(
    "Build an iron bracket and a brass ornament.",
    [
      ...object("bracket", "Iron bracket", opaqueBox(false)),
      ...object("ornament", "Brass ornament", opaqueBox(true)),
      commit,
    ],
    { browserModeling: true, claimGenerationContinuation: async () => true },
  );
  expect(surfaces(records)).toEqual([surface("bracket", "cast-iron-skin")]);
  expect(records.at(-1)).toEqual(commit);
});

it("surfaces the validated combined draft after continuation without overriding a first-round clear", async () => {
  const fetcher = vi
    .fn()
    .mockImplementationOnce(async () =>
      providerResponse([...object("body", "Wood body"), surface("body", null)]),
    )
    .mockImplementationOnce(async () =>
      providerResponse([...object("trim", "Brass trim"), commit]),
    );
  vi.stubGlobal("fetch", fetcher);
  const claimGenerationContinuation = vi.fn(async () => true);
  const stream = await generateCommands({
    provider: "openrouter",
    model: DEEPSEEK_FLASH_1017_MODEL,
    key: "test-key",
    project: blankProject(),
    signal: new AbortController().signal,
    prompt: "Build a wood body and brass trim.",
    claimGenerationContinuation,
  });
  const records = (await new Response(stream).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(claimGenerationContinuation).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(surfaces(records)).toEqual([
    surface("body", null),
    surface("trim", "satin-brass"),
  ]);
  expect(records.at(-1)).toEqual(commit);
});
