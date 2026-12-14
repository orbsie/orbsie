import { createHash } from "node:crypto";
import { inspectCatalogGlb } from "../scripts/lib/catalog-glb-inspection.mjs";
import {
  assetManifest,
  installCatalogRelease,
  type AssetId,
} from "../src/lib/asset-catalog";
import { installWorldPlaybackAssets } from "../src/lib/asset-playback-catalog";
import { CATALOG_ARTICULATION_PROFILE } from "../src/lib/catalog-runtime-profile.mjs";
import { catalogArticulationFixture } from "./fixtures/catalog-articulation";
import {
  assertAuthoringEditCommand,
  assertAuthoringEditResult,
  deriveAuthoringEditScope,
} from "../src/lib/authoring-edit-scope";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compileInteractionPrefab,
  sceneGameplayVerificationPlans,
  MAX_SCENE_GAMEPLAY_SUITES,
  type InteractionPrefab,
} from "../src/lib/interaction-prefabs";
import {
  applyOperation,
  blankProject,
  type ModelCommand,
  projectSchema,
  type Project,
} from "../src/lib/protocol";
import { runGameVerification } from "../src/lib/authoring-playtest";
import {
  createGameProgramState,
  stepGameProgram,
} from "../src/lib/game-program";
import { verifyGameInBackground } from "../src/lib/game-verification-browser";
import {
  createSceneBinding,
  type SceneCompletion,
} from "../src/lib/scene-binding";
import { verifyDetachedGameplay } from "../src/lib/server/detached-gameplay-verification";
import { generateCommands } from "../src/lib/server/generation";
import { OPENAI_DEFAULT_MODEL } from "../src/lib/openai-model-catalog";
import { resolvedEntityLightIntensity } from "../src/lib/entity-light";

function scene() {
  return projectSchema.parse({
    ...blankProject(),
    entities: ["switch", "lamp", "door", "coin"].map((id, i) => ({
      id,
      label: id,
      position: [i * 2, 1, 0],
      geometry: { kind: "crystal", detail: "refined" },
      stage: "ready",
    })),
    game: {
      variables: [{ name: "existing", initial: 7 }],
      rules: [
        {
          id: "existing-rule",
          trigger: { type: "input", action: "jump" },
          actions: [{ type: "add_variable", name: "existing", amount: 1 }],
        },
      ],
    },
  });
}
function bind(spec: InteractionPrefab, original = scene()) {
  const result = compileInteractionPrefab(spec, original);
  return { ...result, project: applyCommands(original, result.commands) };
}
const lamp: InteractionPrefab = {
  version: 1,
  id: "lantern",
  kind: "lamp",
  targetId: "lamp",
  triggerId: "switch",
  light: { color: "#ffd584", intensity: 4, distance: 8 },
};

afterEach(() => vi.unstubAllGlobals());

describe("portable interaction prefabs", () => {
  it("verifies actual on/off light state, input dependence and restart after serialization", async () => {
    const { project: result, verification } = bind(lamp);
    const project = projectSchema.parse(JSON.parse(JSON.stringify(result)));
    expect(project.game!.rules[0].id).toBe("existing-rule");
    expect(project.game!.variables[0]).toEqual({
      name: "existing",
      initial: 7,
    });
    expect(
      project.entities.find(({ id }) => id === "lamp")!.light?.intensity,
    ).toBe(0);
    const proof = await runGameVerification(
      project,
      verification!,
      AbortSignal.timeout(3000),
    );
    expect(proof.status, JSON.stringify(proof)).toBe("passed");
    // A fake switch that changes only the state variable cannot pass the lamp proof.
    const fake = projectSchema.parse({
      ...project,
      game: {
        ...project.game,
        rules: project.game!.rules.map((rule) => ({
          ...rule,
          actions: rule.actions.filter(({ type }) => type !== "set_light"),
        })),
      },
    });
    const rejected = await runGameVerification(
      fake,
      verification!,
      AbortSignal.timeout(3000),
    );
    expect(rejected.status).toBe("failed");
    expect(rejected.cases[0].checks).toContainEqual({
      type: "light-intensity",
      status: "failed",
    });
  });
  it("rejects autonomous lamp timing even when an unrelated click changes a variable", async () => {
    const { project, verification } = bind(lamp);
    const fake = projectSchema.parse({
      ...project,
      game: {
        ...project.game,
        rules: [
          ...project.game!.rules.map((rule) => ({
            ...rule,
            actions: rule.actions.filter(({ type }) => type !== "set_light"),
          })),
          {
            id: "fake-on",
            trigger: { type: "start" },
            actions: [{ type: "set_light", entityId: "lamp", intensity: 4 }],
          },
          {
            id: "fake-off",
            trigger: { type: "timer", seconds: 4 / 60 },
            actions: [{ type: "set_light", entityId: "lamp", intensity: 0 }],
          },
        ],
      },
    });
    const result = await runGameVerification(
      fake,
      sceneGameplayVerificationPlans(fake, [verification])[0],
      AbortSignal.timeout(3000),
    );
    expect(
      await verifyDetachedGameplay(
        fake,
        [],
        "Make a switchable lamp",
        AbortSignal.timeout(3000),
      ),
    ).toMatchObject({ passed: false });
    expect(result.status).toBe("failed");
    for (const test of result.cases)
      expect(test.checks).toContainEqual({
        type: "light-intensity",
        status: "failed",
      });
  });
  it("changes the lamp hue in a scoped material edit without changing its switch rules", () => {
    const { project } = bind(lamp);
    const original = project.entities.find(({ id }) => id === "lamp")!;
    const scope = deriveAuthoringEditScope(
      "Change this color to warm orange",
      "lamp",
      project,
    );
    const light = { ...original.light!, color: "#ff8c38" };
    expect(() =>
      assertAuthoringEditCommand(scope, project, {
        type: "set_light",
        id: "lamp",
        light,
      }),
    ).not.toThrow();
    const changed = projectSchema.parse({
      ...project,
      revision: project.revision + 1,
      entities: project.entities.map((entity) =>
        entity === original ? { ...entity, light } : entity,
      ),
    });
    expect(() => assertAuthoringEditResult(scope, changed)).not.toThrow();
    expect(changed.game).toEqual(project.game);
    expect(() =>
      assertAuthoringEditCommand(scope, project, {
        type: "set_light",
        id: "lamp",
        light: { ...light, distance: 25 },
      }),
    ).toThrow();
  });
  it("starts on when requested and restores that state after a full switch cycle", async () => {
    const { project, verification } = bind({ ...lamp, initialOn: true });
    const proof = await runGameVerification(
      project,
      verification!,
      AbortSignal.timeout(3000),
    );
    expect(proof.status, JSON.stringify(proof)).toBe("passed");
  });
  it("opens and closes a solid door without losing unrelated gameplay", () => {
    const { project } = bind({
      version: 1,
      id: "gate",
      kind: "sliding-door",
      targetId: "door",
      triggerId: "switch",
      openPosition: [4, 4, 0],
    });
    const game = project.game!;
    let state = createGameProgramState(game);
    state = stepGameProgram(game, state, { type: "click", entityId: "switch" });
    expect(state.entityOverrides.door.position).toEqual([4, 4, 0]);
    state = stepGameProgram(game, state, { type: "click", entityId: "switch" });
    expect(state.entityOverrides.door.position).toEqual([4, 1, 0]);
    state = stepGameProgram(game, state, { type: "input", action: "jump" });
    expect(state.variables.existing).toBe(8);
  });
  it("animates a hinged door around its authored origin and limits repeated collection", () => {
    const { project } = bind({
      version: 1,
      id: "hinge",
      kind: "hinged-door",
      targetId: "door",
      triggerId: "switch",
      openRotation: [0, Math.PI / 2, 0],
    });
    const game = project.game!;
    let state = stepGameProgram(game, createGameProgramState(game), {
      type: "click",
      entityId: "switch",
    });
    state = stepGameProgram(game, state, { type: "tick", delta: 0.4 });
    expect(state.entityOverrides.door.rotation?.[1]).toBeCloseTo(Math.PI / 2);
    const collected = bind(
      {
        version: 1,
        id: "token",
        kind: "collectible",
        targetId: "coin",
        score: 5,
      },
      project,
    ).project.game!;
    let score = stepGameProgram(collected, createGameProgramState(collected), {
      type: "collect",
      entityId: "coin",
    });
    score = stepGameProgram(collected, score, {
      type: "collect",
      entityId: "coin",
    });
    expect(score.score).toBe(5);
  });
  it("rejects duplicate binding, missing targets and resource overflow", () => {
    const { project } = bind(lamp);
    expect(() => compileInteractionPrefab(lamp, project)).toThrow(
      "already exists",
    );
    expect(() =>
      compileInteractionPrefab({ ...lamp, targetId: "missing" }, project),
    ).toThrow("finished target");
    expect(() =>
      compileInteractionPrefab(
        { ...lamp, light: { color: "#ffffff", intensity: 1000, distance: 10 } },
        scene(),
      ),
    ).toThrow();
    const tooMany = {
      ...scene(),
      entities: Array.from({ length: 9 }, (_, i) => ({
        ...scene().entities[0],
        id: `light-${i}`,
        light: { color: "#ffffff", intensity: 1, distance: 4 },
      })),
    };
    expect(projectSchema.safeParse(tooMany).success).toBe(false);
    const noLight = {
      ...project,
      entities: project.entities.map(({ light: _light, ...entity }) => entity),
    };
    expect(projectSchema.safeParse(noLight).success).toBe(false);
  });
  it("rebinds a saved prefab by revision and preserves unrelated rules and entities", async () => {
    const other: InteractionPrefab = {
      version: 1,
      id: "coin",
      kind: "collectible",
      targetId: "coin",
      score: 3,
    };
    const original = projectSchema.parse(
      JSON.parse(JSON.stringify(bind(other, bind(lamp).project).project)),
    );
    const revised = {
      ...lamp,
      triggerId: "door",
      light: { ...lamp.light, intensity: 7 },
    };
    const { commands } = compileInteractionPrefab(revised, original, {
      expectedRevision: 0,
    });
    const result = applyCommands(original, commands);
    expect(result.interactionPrefabs).toMatchObject([
      { revision: 1, spec: revised },
      { revision: 0, spec: other },
    ]);
    const unrelated = (project: Project) =>
      project.game!.rules.filter(({ id }) => !id.startsWith("pf_lantern_"));
    expect(unrelated(result)).toEqual(unrelated(original));
    expect(result.entities.filter(({ id }) => id !== "lamp")).toEqual(
      original.entities.filter(({ id }) => id !== "lamp"),
    );
    expect(() =>
      compileInteractionPrefab(revised, result, { expectedRevision: 0 }),
    ).toThrow("revision");
    expect(
      await verifyGameInBackground(
        result,
        sceneGameplayVerificationPlans(result)[0],
        AbortSignal.timeout(3000),
      ),
    ).toMatchObject({ status: "passed" });
    const missingSwitch = applyCommands(result, [
      { type: "remove_entity", id: "door" },
    ]);
    expect(missingSwitch.interactionPrefabs).toMatchObject([{ spec: other }]);
    expect(missingSwitch.game!.rules).toEqual(unrelated(original));
  });

  it("rejects conflicting namespaces and does not hide a suite beyond the cap", () => {
    const { project } = bind(lamp);
    const unsafelyEdited = projectSchema.parse({
      ...project,
      game: {
        ...project.game,
        rules: [
          ...project.game!.rules,
          {
            id: "pf_lantern_custom",
            trigger: { type: "input", action: "jump" },
            actions: [{ type: "add_score", amount: 1 }],
          },
        ],
      },
    });
    expect(() =>
      compileInteractionPrefab(lamp, unsafelyEdited, { expectedRevision: 0 }),
    ).toThrow("namespace");
    const [proof] = sceneGameplayVerificationPlans(project);
    const bindings = Array.from({ length: 8 }, (_, index) => ({
      revision: 0,
      spec: {
        ...project.interactionPrefabs![0].spec,
        targetId: `lamp-${index}`,
      },
    }));
    const proposed = [proof, { ...proof, cases: proof.cases.slice(0, 1) }];
    const savedProject = { ...project, interactionPrefabs: bindings };
    const plans = sceneGameplayVerificationPlans(savedProject, proposed);
    expect(plans).toHaveLength(MAX_SCENE_GAMEPLAY_SUITES);
    expect(sceneGameplayVerificationPlans(savedProject, plans)).toEqual(plans);
    expect(() =>
      sceneGameplayVerificationPlans(savedProject, [...proposed, proof]),
    ).toThrow("verification budget");
  });

  it("does not emit light from a hidden target or change the saved initial state", () => {
    const entity = { light: { color: "#ffffff", intensity: 0, distance: 4 } };
    expect(resolvedEntityLightIntensity(entity, { lightIntensity: 4 })).toBe(4);
    expect(
      resolvedEntityLightIntensity(entity, {
        lightIntensity: 4,
        visible: false,
      }),
    ).toBe(0);
    expect(entity.light.intensity).toBe(0);
  });
});

function applyCommands(original: Project, commands: readonly unknown[]) {
  let cursor = {
    runId: "prefab-fixture",
    sequence: 0,
    seen: new Set<string>(),
  };
  let project = original;
  for (const command of commands) {
    const sequence = cursor.sequence + 1;
    ({ project, cursor } = applyOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: cursor.runId,
        sequence,
        operationId: `operation-${sequence}`,
        baseRevision: project.revision,
        command,
      },
      cursor,
    ));
  }
  return project;
}

async function authorPrefab(
  project: Project,
  bindRecord: object,
  {
    browserModeling = true,
    selected,
    strict = false,
    prompt = "Bind the lamp switch",
  }: {
    browserModeling?: boolean;
    selected?: string;
    strict?: boolean;
    prompt?: string;
  } = {},
) {
  const commit = { type: "commit_revision", message: "The lamp works." };
  const wireCommit = strict
    ? {
        ...commit,
        playtest: { present: false },
        verification: { present: false },
      }
    : commit;
  const providerFetch = vi.fn<typeof fetch>(
    async () =>
      new Response(
        "data: " +
          JSON.stringify({
            choices: [
              {
                delta: {
                  content: JSON.stringify({
                    commands: [bindRecord, wireCommit],
                  }),
                },
                finish_reason: "stop",
              },
            ],
          }) +
          "\n\ndata: [DONE]\n\n",
      ),
  );
  vi.stubGlobal("fetch", providerFetch);
  const onComplete = vi.fn(async (_completion: SceneCompletion) => {});
  const stream = await generateCommands({
    provider: "openai",
    model: OPENAI_DEFAULT_MODEL,
    key: "fixture-key-for-prefabs",
    project,
    selected,
    prompt,
    browserModeling,
    ...(strict ? { outputFormat: "json-schema-strict" as const } : {}),
    prepareBackgroundReview: true,
    lifecycle: { onComplete },
    signal: AbortSignal.timeout(3000),
  });
  const records = (await new Response(stream).text())
    .trim()
    .split("\n")
    .map((record) => JSON.parse(record));
  return { records, onComplete, providerFetch, commit };
}

const bindingRecord = {
  type: "bind_interaction_prefab",
  expectedRevision: null,
  prefab: lamp,
};

describe("interaction prefab authoring stream", () => {
  it("expands a native provider envelope and verifies the serialized scene on the client and server", async () => {
    const original = scene();
    const { records, onComplete, providerFetch, commit } = await authorPrefab(
      original,
      bindingRecord,
    );
    expect(records.map(({ type }) => type)).toEqual([
      "set_light",
      "set_game",
      "record_interaction_prefab",
      "commit_revision",
    ]);
    expect(records.at(-1)).toEqual(commit);
    const [, request] = providerFetch.mock.calls[0];
    expect(JSON.parse(String(request?.body))).toMatchObject({
      response_format: { type: "json_object" },
      messages: [
        { content: expect.stringContaining("bind_interaction_prefab") },
        expect.any(Object),
      ],
    });
    const saved = projectSchema.parse(
      JSON.parse(JSON.stringify(applyCommands(original, records))),
    );
    expect(saved.interactionPrefabs?.[0]).toMatchObject({
      revision: 0,
      spec: lamp,
    });
    const completion = onComplete.mock.calls[0][0];
    expect(completion.binding.digest).toBe(
      (await createSceneBinding(saved)).digest,
    );
    const [suite] = sceneGameplayVerificationPlans(saved);
    expect(completion.initialReview?.gameplayPlans).toEqual([suite]);
    expect(
      await verifyGameInBackground(saved, suite, AbortSignal.timeout(3000)),
    ).toMatchObject({ status: "passed" });
    expect(
      await verifyDetachedGameplay(
        saved,
        [],
        "Bind the lamp switch",
        AbortSignal.timeout(3000),
      ),
    ).toMatchObject({ passed: true });
  });

  it("compiles a strict provider bind into canonical children and a saved prefab", async () => {
    const original = scene();
    const { records, onComplete, providerFetch } = await authorPrefab(
      original,
      {
        ...bindingRecord,
        prefab: { ...lamp, initialOn: false },
      },
      { strict: true },
    );
    expect(records.map(({ type }) => type)).toEqual([
      "set_light",
      "set_game",
      "record_interaction_prefab",
      "commit_revision",
    ]);
    const [, request] = providerFetch.mock.calls[0];
    const format = JSON.parse(String(request?.body)).response_format;
    expect(format).toMatchObject({
      type: "json_schema",
      json_schema: { strict: true },
    });
    expect(JSON.stringify(format)).toContain("bind_interaction_prefab");
    expect(JSON.stringify(format)).not.toContain("record_interaction_prefab");
    const saved = projectSchema.parse(
      JSON.parse(JSON.stringify(applyCommands(original, records))),
    );
    expect(saved.interactionPrefabs?.[0]).toMatchObject({
      revision: 0,
      spec: lamp,
    });
    expect(onComplete.mock.calls[0][0].binding.digest).toBe(
      (await createSceneBinding(saved)).digest,
    );
  });

  it.each([
    {
      ...bindingRecord,
      prefab: { ...lamp, initialOn: false, unexpected: true },
    },
    {
      type: "record_interaction_prefab",
      expectedRevision: null,
      prefab: { revision: 0, spec: lamp },
    },
  ])(
    "rejects invalid strict prefab provider records before applying children",
    async (record) => {
      const { records, onComplete } = await authorPrefab(scene(), record, {
        strict: true,
      });
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ error: expect.any(String) });
      expect(onComplete).not.toHaveBeenCalled();
    },
  );

  it.each([{ browserModeling: false }, { selected: "lamp" }])(
    "rejects a disabled or out-of-scope prefab before streaming expanded commands (%j)",
    async (options) => {
      const { records, onComplete } = await authorPrefab(
        scene(),
        bindingRecord,
        options,
      );
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({ error: expect.any(String) });
      expect(onComplete).not.toHaveBeenCalled();
    },
  );

  it("does not apply any child when a light budget rejects the prefab", async () => {
    const original = scene();
    const project = projectSchema.parse({
      ...original,
      entities: [
        ...original.entities,
        ...Array.from({ length: 8 }, (_, index) => ({
          ...original.entities[0],
          id: `light-${index}`,
          light: { color: "#ffffff", intensity: 1, distance: 4 },
        })),
      ],
    });
    const { records, onComplete } = await authorPrefab(project, bindingRecord);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      diagnostic: { protocolSubreason: "command-apply-rejected" },
    });
    expect(onComplete).not.toHaveBeenCalled();
    expect(project.interactionPrefabs).toBeUndefined();
    expect(project.game).toEqual(original.game);
  });

  it("keeps a saved prefab across output compaction and ignores its exact replay", async () => {
    const project = scene();
    const replies = [
      { commands: [bindingRecord], finish: "length" },
      {
        commands: [
          bindingRecord,
          { type: "commit_revision", message: "Done." },
        ],
        finish: "stop",
      },
    ];
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      const reply = replies.shift()!;
      const content = JSON.stringify({ commands: reply.commands });
      return new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: reply.finish }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    vi.stubGlobal("fetch", fetch);
    const signal = AbortSignal.timeout(3000);
    const stream = await generateCommands({
      provider: "openai",
      model: OPENAI_DEFAULT_MODEL,
      key: "fixture-key-for-prefabs",
      project,
      prompt: "Bind the lamp switch",
      browserModeling: true,
      signal,
      claimOutputContinuation: async () => true,
    });
    const records = (await new Response(stream).text())
      .trim()
      .split("\n")
      .map((record) => JSON.parse(record));
    expect(records.map(({ type }) => type)).toEqual([
      "set_light",
      "set_game",
      "record_interaction_prefab",
      "generation_compaction",
      "commit_revision",
    ]);
    const request = JSON.parse(String(fetch.mock.calls[1][1]?.body));
    const continuation = JSON.parse(request.messages[1].content);
    expect(continuation.project.interactionPrefabs).toMatchObject([
      { revision: 0, spec: lamp },
    ]);
    expect(continuation.continuation.acceptedCommands).toBe(3);
  });

  it("keeps compiler metadata private from direct provider output", async () => {
    const record = compileInteractionPrefab(lamp, scene()).commands.at(
      -1,
    ) as ModelCommand;
    const { records, onComplete } = await authorPrefab(scene(), record);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ error: expect.any(String) });
    expect(onComplete).not.toHaveBeenCalled();
  });
});

const character: InteractionPrefab = {
  version: 1,
  id: "guide",
  kind: "character-route",
  targetId: "guide",
  triggerId: "switch",
  destination: [0, 1, 3],
  duration: 0.65,
  idleClip: "clip-0",
  walkClip: "clip-1",
  interactionClip: "clip-2",
};
const shuttle: InteractionPrefab = {
  version: 1,
  id: "ferry",
  kind: "shuttle",
  targetId: "ferry",
  destination: [2, 0, 0],
  duration: 0.8,
  seatId: "seat",
  seatNodeId: "node-3",
  seatPosition: [0, 1.5, 0],
};
const planet: InteractionPrefab = {
  version: 1,
  id: "sphere",
  kind: "planet-surface",
  targetId: "sphere",
  radius: 4,
  anchors: [
    { entityId: "lamp", direction: [1, 1, 0] },
    { entityId: "switch", direction: [0, 1, 0.3], offset: 0.15 },
  ],
  nightLampId: "lantern",
};

async function motionScene() {
  const movingBytes = catalogArticulationFixture((json) => {
    const animation = structuredClone(json.animations[1]);
    animation.name = "Interaction";
    animation.channels[0].target.node = 1;
    json.animations.push(animation);
  });
  const shuttleBytes = catalogArticulationFixture((json) => {
    delete json.nodes[0].skin;
    json.skins.length = 0;
    delete json.meshes[0].primitives[0].attributes.JOINTS_0;
    delete json.meshes[0].primitives[0].attributes.WEIGHTS_0;
    json.animations.length = 0;
    Object.assign(json.nodes[3], { translation: [0.25, 0, 0.25] });
  });
  const records = await Promise.all(
    [
      { bytes: movingBytes, name: "guide", tags: [] },
      { bytes: shuttleBytes, name: "ferry", tags: ["platform"] },
    ].map(async ({ bytes, name, tags }) => {
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const inspected = await inspectCatalogGlb(bytes, {
        runtimeProfile: CATALOG_ARTICULATION_PROFILE,
        nodeIndices: [3],
      });
      return {
        id: `fixture.motion-${name}` as AssetId,
        path: `/models/catalog/${sha256}.glb`,
        sizeBytes: bytes.byteLength,
        sha256,
        tags,
        ...inspected,
      };
    }),
  );
  const assets = records.map((record) => ({
    ...assetManifest.assets[0],
    ...record,
    bounds: { ...record.bounds, origin: "authored fixture origin" },
    label: record.id,
    storage: "gcs" as const,
    promptSummary:
      "A bounded source rig used to exercise the interaction compiler.",
  }));
  installCatalogRelease({
    version: "motion-prefab-fixture",
    assets,
    sources: [],
    searchIds: [],
  });
  const base = scene();
  return projectSchema.parse({
    ...base,
    entities: [
      ...base.entities,
      ...records.map(({ id }, i) => ({
        id: i === 0 ? "guide" : "ferry",
        label: i === 0 ? "Guide" : "Ferry",
        stage: "ready",
        position: [0, i === 0 ? 1 : 0, 0],
        scale: [1, 1, 1],
        ...(i === 1 ? { rotation: [0, Math.PI / 2, 0] } : {}),
        geometry: { kind: "asset", assetId: id, detail: "refined" },
      })),
      { ...base.entities[0], id: "seat", label: "Seat" },
    ],
  });
}

describe("character routes, shuttles and planet surfaces", () => {
  afterEach(() =>
    installWorldPlaybackAssets(
      assetManifest,
      assetManifest.assets.map(({ id }) => id),
    ),
  );

  it("lowers a native strict character route and independently measures movement, idle and interaction after reload", async () => {
    const before = await motionScene();
    const result = await authorPrefab(
      before,
      {
        type: "bind_interaction_prefab",
        expectedRevision: null,
        prefab: character,
      },
      { strict: true, prompt: "Build a guided character route" },
    );
    expect(result.records.map(({ type }) => type)).toEqual([
      "set_game",
      "record_interaction_prefab",
      "commit_revision",
    ]);
    const saved = projectSchema.parse(
      JSON.parse(JSON.stringify(applyCommands(before, result.records))),
    );
    const [proof] = sceneGameplayVerificationPlans(saved);
    const verified = await verifyGameInBackground(
      saved,
      proof,
      AbortSignal.timeout(3000),
    );
    expect(verified.status, JSON.stringify(verified.cases)).toBe("passed");
    expect(saved.game!.rules[0]).toEqual(before.game!.rules[0]);

    const neutralMotion = projectSchema.parse({
      ...saved,
      game: {
        ...saved.game,
        rules: saved.game!.rules.map((rule) =>
          rule.id === "pf_guide_out"
            ? {
                ...rule,
                trigger: { type: "timer", seconds: 1 / 60, repeat: false },
              }
            : rule,
        ),
      },
    });
    const simulated = await runGameVerification(
      neutralMotion,
      proof,
      AbortSignal.timeout(3000),
    );
    expect(simulated.status).toBe("failed");
    expect(simulated.cases[0].checks).toContainEqual({
      type: "entity-moved",
      status: "failed",
    });

    expect(() =>
      compileInteractionPrefab({ ...character, walkClip: "clip-8" }, before),
    ).toThrow("admitted");
    const changed = applyCommands(
      saved,
      compileInteractionPrefab(
        { ...character, destination: [1, 1, 3] },
        saved,
        { expectedRevision: 0 },
      ).commands,
    );
    expect(changed.interactionPrefabs?.[0]).toMatchObject({
      revision: 1,
      spec: { destination: [1, 1, 3] },
    });
    expect(changed.game!.rules[0]).toEqual(before.game!.rules[0]);
    expect(() =>
      compileInteractionPrefab(character, changed, { expectedRevision: 0 }),
    ).toThrow("revision");
  });

  it("controls a bounded shuttle with the two inputs and moves an exact-node seat", async () => {
    const source = await motionScene();
    const streamed = await authorPrefab(
      source,
      {
        type: "bind_interaction_prefab",
        expectedRevision: null,
        prefab: shuttle,
      },
      { strict: true, prompt: "Set up a two-dock shuttle with a seat" },
    );
    expect(streamed.records.map(({ type }) => type)).toEqual([
      "set_transform",
      "set_game",
      "record_interaction_prefab",
      "commit_revision",
    ]);
    const saved = projectSchema.parse(
      JSON.parse(JSON.stringify(applyCommands(source, streamed.records))),
    );
    expect(saved.entities.find(({ id }) => id === "seat")?.attachment).toEqual({
      parentEntityId: "ferry",
      nodeId: "node-3",
    });
    const [proof] = sceneGameplayVerificationPlans(saved);
    const verified = await runGameVerification(
      saved,
      proof,
      AbortSignal.timeout(3000),
    );
    expect(verified.status, JSON.stringify(verified.cases)).toBe("passed");
    expect(() =>
      compileInteractionPrefab({ ...shuttle, seatNodeId: "node-0" }, source),
    ).toThrow("admitted seat");
    const brokenSeat = projectSchema.parse({
      ...saved,
      entities: saved.entities.map((entity) =>
        entity.id === "seat" ? { ...entity, attachment: undefined } : entity,
      ),
    });
    const failed = await runGameVerification(
      brokenSeat,
      proof,
      AbortSignal.timeout(3000),
    );
    expect(
      failed.cases[0].checks
        .filter(({ type }) => type === "entity-moved")
        .map(({ status }) => status),
    ).toEqual(["passed", "failed"]);
  });

  it("walks the composed spherical surface and verifies radial props and the existing night lamp", async () => {
    const before = bind(lamp).project;
    const shell = {
      id: "sphere",
      label: "Round shell",
      stage: "ready",
      position: [0, 0, 0],
      scale: [1, 1, 1],
      geometry: {
        kind: "custom",
        detail: "refined",
        parts: [
          {
            shape: "sphere",
            position: [0, 0, 0],
            scale: [4, 4, 4],
            color: "#335688",
          },
        ],
      },
    };
    const start = projectSchema.parse({
      ...before,
      entities: [...before.entities, shell],
    });
    const streamed = await authorPrefab(
      start,
      {
        type: "bind_interaction_prefab",
        expectedRevision: null,
        prefab: {
          ...planet,
          anchors: {
            present: true,
            value: planet.anchors!.map(({ offset, ...anchor }) => ({
              ...anchor,
              offset:
                offset === undefined
                  ? { present: false }
                  : { present: true, value: offset },
            })),
          },
          nightLampId: { present: true, value: planet.nightLampId },
        },
      },
      {
        strict: true,
        prompt: "Compose a radial planet surface and night lighting",
      },
    );
    expect(streamed.records.map(({ type }) => type)).toEqual([
      "set_transform",
      "set_transform",
      "set_environment",
      "set_game",
      "record_interaction_prefab",
      "commit_revision",
    ]);
    const saved = projectSchema.parse(
      JSON.parse(JSON.stringify(applyCommands(start, streamed.records))),
    );
    expect(saved.game?.controller).toEqual({
      type: "planet",
      center: [0, 0, 0],
      radius: 4,
    });
    expect(saved.environment.sky).toBe("#13182f");
    expect(saved.game!.rules).toEqual(start.game!.rules);
    const plans = sceneGameplayVerificationPlans(saved);
    expect(plans).toHaveLength(2);
    for (const plan of plans) {
      const result = await runGameVerification(
        saved,
        plan,
        AbortSignal.timeout(3000),
      );
      expect(result.status, JSON.stringify(result.cases)).toBe("passed");
    }
    expect(() =>
      compileInteractionPrefab({ ...planet, radius: 5 }, start),
    ).toThrow("scaled radius");
    const grid = projectSchema.parse({
      ...start,
      game: {
        ...start.game,
        controller: {
          type: "grid",
          cellSize: 1,
          stepSeconds: 0.3,
          repeat: "hold",
        },
      },
    });
    expect(() => compileInteractionPrefab(planet, grid)).toThrow(
      "different player controller",
    );
    const withoutShell = applyCommands(saved, [
      { type: "remove_entity", id: "sphere" },
    ]);
    expect(withoutShell.game?.controller).toBeUndefined();
    expect(withoutShell.game?.rules).toEqual(start.game?.rules);
  });
});
