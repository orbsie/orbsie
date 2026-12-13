import { afterEach, expect, it, vi } from "vitest";
import { compileModelKit, modelKitSpecSchema } from "../src/lib/model-kit";
import {
  generateCommands,
  systemPromptForCapabilities,
} from "../src/lib/server/generation";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";

const kit = {
  version: 1,
  id: "village",
  style: "lantern-lock",
  landmarks: [{ id: "tower", kind: "lockhouse", position: [3, 0, 0] }],
};
const recipe = {
  id: "maze",
  signals: [{ type: "collect", id: "key", entityId: "key" }],
  blockers: [{ id: "gate", entityId: "gate", requires: ["key"] }],
  exit: { entityId: "exit", requires: ["key"] },
};
const commit = {
  type: "commit_revision",
  message: "Ready",
  verification: {
    version: 1,
    cases: [
      {
        id: "play",
        segments: [{ frames: 60, held: ["right"] }],
        checks: [{ type: "input-response" }, { type: "restart" }],
      },
    ],
  },
};
function base(): Project {
  return projectSchema.parse({
    ...blankProject(),
    entities: ["key", "gate", "exit"].map((id, i) => ({
      id,
      label: id,
      position: [i * 2, 0, 0],
      stage: "ready",
      geometry: { kind: "crystal", detail: "refined" },
      behavior: {
        type: id === "key" ? "collect" : id === "gate" ? "solid" : "static",
      },
    })),
  });
}
async function run(records: unknown[], extra: Record<string, unknown> = {}) {
  const content = JSON.stringify({ commands: records });
  const fetcher = vi.fn(
    async () =>
      new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  const stream = await generateCommands({
    provider: "openai",
    model: "gpt-6-astra",
    key: "synthetic-compiler-key",
    prompt: "Build a detailed place",
    project: blankProject(),
    signal: new AbortController().signal,
    browserModeling: true,
    surfaceSlotEditing: true,
    outputFormat: "json-object",
    ...extra,
  });
  const result = (await new Response(stream).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  return { result, fetcher };
}
afterEach(() => vi.unstubAllGlobals());
it("lowers an original detailed kit into editable canonical records without metadata leaks", async () => {
  const { result, fetcher } = await run([
    { type: "build_model_kit", kit },
    { type: "commit_revision", message: "Detailed tower ready." },
  ]);
  expect(result[0]).toMatchObject({
    type: "reserve_entity",
    entity: { id: "village-tower", assetPolicy: "new-only" },
  });
  expect(result.find((entry) => entry.type === "set_geometry")).toMatchObject({
    id: "village-tower",
    geometry: { job: { backend: "browser-manifold" } },
  });
  expect(result.some((entry) => entry.type === "set_anchor")).toBe(true);
  expect(
    result.some((entry) => entry.type === "set_surface" && entry.slot),
  ).toBe(true);
  expect(result.at(-1)).toMatchObject({ type: "commit_revision" });
  expect(result.some((entry) => entry.type === "build_model_kit")).toBe(false);
  expect(fetcher).toHaveBeenCalledOnce();
});
it("compiles ready game dependencies into one portable game program", async () => {
  const { result } = await run(
    [{ type: "build_game_system", recipe }, commit],
    { project: base(), browserModeling: false },
  );
  expect(result[0]).toMatchObject({
    type: "set_game",
    game: { modules: [{ type: "inventory" }] },
  });
  expect(result.at(-1)).toMatchObject({ type: "commit_revision" });
});
it("rejects a missing game entity before emitting a partial program", async () => {
  const { result } = await run([{ type: "build_game_system", recipe }, commit]);
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({
    failure: "parser-failure",
    diagnostic: { application: { reason: "missing-game-entity" } },
  });
});
it("checks every kit placement before emitting its first reservation", async () => {
  const { result } = await run([
    {
      type: "build_model_kit",
      kit: {
        ...kit,
        landmarks: [
          ...kit.landmarks,
          { id: "arch", kind: "spillway-arch", position: [3, 0, 0] },
        ],
      },
    },
  ]);
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({ failure: "parser-failure" });
});
it("does not permit a kit to change unrelated selected objects", async () => {
  const { result } = await run([{ type: "build_model_kit", kit }], {
    project: base(),
    selected: "key",
    prompt: "Make this taller",
  });
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({
    failure: "parser-failure",
    diagnostic: { protocolSubreason: "edit-scope-rejected" },
  });
});
it("advertises compiled records only on compatible output formats and browser capabilities", () => {
  const compatible = systemPromptForCapabilities(
    false,
    true,
    "json-object",
    false,
    true,
  );
  expect(compatible).toContain("build_model_kit");
  expect(compatible).toContain("build_game_system");
  expect(
    systemPromptForCapabilities(false, false, "json-object"),
  ).not.toContain("build_model_kit");
  expect(
    systemPromptForCapabilities(false, true, "json-schema-strict", false, true),
  ).not.toContain("build_game_system");
});

it("does not charge a repeated compiled kit against the command limit after compaction", async () => {
  const kitSize = compileModelKit(modelKitSpecSchema.parse(kit)).costs.commands;
  const sceneUpdates = Array.from({ length: 249 - kitSize }, () => ({
    type: "set_environment",
    sky: "#aabbcc",
  }));
  const replies = [
    {
      records: [{ type: "build_model_kit", kit }, ...sceneUpdates],
      finish: "length",
    },
    {
      records: [
        { type: "build_model_kit", kit },
        { type: "commit_revision", message: "Ready." },
      ],
      finish: "stop",
    },
  ];
  const fetcher = vi.fn(async () => {
    const reply = replies.shift()!;
    const content = JSON.stringify({ commands: reply.records });
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: reply.finish }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  vi.stubGlobal("fetch", fetcher);
  const claim = vi.fn(async () => true);
  const stream = await generateCommands({
    provider: "openai",
    model: "gpt-6-astra",
    key: "synthetic-compiler-key",
    prompt: "Build an original detailed place",
    project: blankProject(),
    signal: new AbortController().signal,
    browserModeling: true,
    surfaceSlotEditing: true,
    outputFormat: "json-object",
    claimOutputContinuation: claim,
  });
  const records = (await new Response(stream).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(
    records.filter((record) => record.type === "reserve_entity"),
  ).toHaveLength(1);
  expect(records.filter(({ type }) => type === "set_environment")).toHaveLength(
    sceneUpdates.length,
  );
  expect(records.at(-1)).toMatchObject({ type: "commit_revision" });
  expect(claim).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
