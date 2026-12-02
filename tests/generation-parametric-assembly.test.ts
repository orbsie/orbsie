import { afterEach, expect, it, vi } from "vitest";
import { compileParametricAssembly } from "../src/lib/parametric-assembly";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import { generateCommands } from "../src/lib/server/generation";

const assembly = {
  version: 1,
  id: "archway",
  template: "opening-frame",
  position: [0, 0, 0],
  parameters: {
    openingWidth: 2.2,
    openingHeight: 3,
    memberWidth: 0.18,
    depth: 0.24,
  },
};
const macro = { type: "build_parametric_assembly", assembly };
const commit = { type: "commit_revision", message: "The frame is ready." };

afterEach(() => vi.unstubAllGlobals());

async function replay(project: Project, browserModeling: boolean) {
  const content = JSON.stringify({ commands: [macro, commit] });
  const fetcher = vi.fn(
    async () =>
      new Response(
        `data: ${JSON.stringify({
          choices: [{ delta: { content }, finish_reason: "stop" }],
        })}\n\ndata: [DONE]\n\n`,
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  const commands = await generateCommands({
    provider: "openrouter",
    model: "synthetic",
    key: "fixture-only",
    browserModeling,
    project,
    prompt: "Build an editable frame around a 2.2 meter opening.",
    signal: new AbortController().signal,
    outputFormat: "json-object",
  });
  return (await new Response(commands).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

it("expands a single model assembly record into editable parts, anchors and one commit", async () => {
  const expected = compileParametricAssembly(assembly);
  const result = await replay(blankProject(), true);
  expect(result.map(({ type }) => type)).toEqual([
    ...expected.commands.map(({ type }) => type),
    "commit_revision",
  ]);
  expect(result).toContainEqual(
    expect.objectContaining({
      type: "create_group",
      group: expect.objectContaining({ id: "archway" }),
    }),
  );
  for (const { id, recipe } of expected.components)
    expect(result).toContainEqual(
      expect.objectContaining({
        type: "set_geometry",
        id,
        geometry: expect.objectContaining({
          job: { backend: "browser-manifold", recipe },
        }),
      }),
    );
  expect(result.at(-1)).toEqual(commit);
});

it("rejects a colliding late part before publishing any of the assembly", async () => {
  const expected = compileParametricAssembly(assembly);
  const collision = expected.components.at(-1)!;
  const project = projectSchema.parse({
    ...blankProject(),
    entities: [
      {
        id: collision.id,
        label: "Existing column",
        position: [7, 0, 0],
        stage: "ready",
        geometry: { kind: "rock", detail: "refined" },
      },
    ],
  });
  const result = await replay(project, true);
  expect(result).toHaveLength(1);
  expect(result[0]).toHaveProperty("error");
});

it("preserves the existing capabilities on clients that cannot bake the templates", async () => {
  const result = await replay(blankProject(), false);
  expect(result).toHaveLength(1);
  expect(result[0]).toHaveProperty("error");
});
