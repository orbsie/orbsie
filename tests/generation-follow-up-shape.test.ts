import { afterEach, expect, it, vi } from "vitest";
import { followUpShapeInspectionInstructions } from "../src/lib/server/custom-part-shape-inspection";
import { modelCapabilities } from "../src/lib/model-capabilities";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import { createSceneBinding } from "../src/lib/scene-binding";
import { DEEPSEEK_FLASH_1017_MODEL } from "../src/lib/server/free-provider-config";
import { generateCommands } from "../src/lib/server/generation";

afterEach(() => vi.unstubAllGlobals());

const support = {
  shape: "box",
  position: [0, 0.5, 0],
  scale: [1, 1, 1],
  color: "#a7552b",
};
const cap = {
  shape: "box",
  position: [0, 2.5, 0],
  scale: [2, 1, 0.5],
  color: "#d77712",
};
const taperedCap = {
  ...cap,
  shape: "lathe",
  position: [0, 1.5, 0],
  scale: [0.8, 0.5, 0.6],
  profile: [
    [0, -1],
    [0.8, -0.5],
    [0.9, 0],
    [0.3, 0.75],
    [0, 1],
  ],
};
const initialGeometry = {
  kind: "custom",
  parts: [support, cap],
  detail: "refined",
};
const target = {
  id: "amber-lantern",
  label: "Amber Lantern",
  position: [3, 2, -5],
  scale: [1.5, 1, 0.7],
  rotation: [0, 0.35, 0],
  geometry: initialGeometry,
  stage: "ready",
};
const fixture = () =>
  projectSchema.parse({
    ...blankProject(),
    revision: 9,
    entities: [
      {
        ...target,
        id: "marked-dial",
        label: "Marked Dial",
        position: [1, 0, 0],
      },
      target,
    ],
    game: {
      rules: [
        {
          id: "dial-click",
          trigger: { type: "click", entityId: "marked-dial" },
          actions: [{ type: "add_score", amount: 2 }],
        },
      ],
    },
  });

const commit = { type: "commit_revision", message: "Done." };
function mockProvider(...commands: unknown[]) {
  const events = [
    {
      choices: [
        {
          delta: {
            content:
              [...commands, commit]
                .map((command) => JSON.stringify(command))
                .join("\n") + "\n",
          },
        },
      ],
    },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
  ];
  const fetcher = vi.fn<typeof fetch>(
    async () =>
      new Response(
        events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") +
          "data: [DONE]\n\n",
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

function request(
  project: Project,
  overrides: Partial<Parameters<typeof generateCommands>[0]> = {},
) {
  return generateCommands({
    provider: "openrouter",
    model: DEEPSEEK_FLASH_1017_MODEL,
    key: "test-key",
    project,
    prompt: "Curve this cap and bring it down to its support.",
    selected: target.id,
    signal: new AbortController().signal,
    ...overrides,
  });
}

function providerMessages(fetcher: ReturnType<typeof mockProvider>, round = 0) {
  return JSON.parse(String(fetcher.mock.calls[round][1]?.body)).messages;
}

it("gives DeepSeek the selected shape before its first command and remeasures the saved edit", async () => {
  const project = fixture();
  const before = structuredClone(project);
  const initialBinding = await createSceneBinding(before);
  const edit = {
    type: "set_geometry",
    id: target.id,
    geometry: { ...initialGeometry, parts: [support, taperedCap] },
  };
  const fetcher = mockProvider(edit);
  let saved: Project | undefined;
  const pending = request(project, {
    lifecycle: {
      onComplete: ({ project: updated }) => {
        saved = updated;
      },
    },
  });
  // The caller can move to another revision while server-side inspection yields.
  project.entities[1].position = [12, 12, 12];
  project.revision++;
  const stream = await pending;
  expect(
    (await new Response(stream).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line)),
  ).toEqual([edit, commit]);
  expect(fetcher).toHaveBeenCalledOnce();
  const messages = providerMessages(fetcher);
  expect(typeof messages[1].content).toBe("string");
  expect(messages[0].content).toContain("conservative lower bounds");
  expect(messages[0].content).toContain(
    "Overlap candidates alone cannot establish surface contact",
  );
  expect(messages[0].content).toContain(
    "preserving unrelated parts, scene content, and gameplay rules",
  );
  const content = JSON.parse(messages[1].content);
  expect(content.project).toEqual(before);
  const initial = content.customPartShapeInspection;
  expect(initial).toMatchObject({
    projectId: before.id,
    revision: before.revision,
    sceneDigest: initialBinding.digest,
    basis: "procedural-model-local",
    resolution: 16,
    candidateCount: 1,
    objects: [
      {
        entityId: target.id,
        dimensionsMeters: [2, 3, 1],
        parts: [
          { index: 0, shape: "box", min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
          { index: 1, shape: "box", min: [-1, 2, -0.25], max: [1, 3, 0.25] },
        ],
        partClearance: {
          closestPositiveSeparations: [
            { partIndices: [0, 1], lowerBoundMeters: 1 },
          ],
          overlapCandidates: [],
        },
      },
    ],
  });
  expect(initial.objects).toHaveLength(1);
  expect(initial.objects[0].silhouette.front.split("\n")).toHaveLength(16);
  expect(saved).toBeDefined();
  const reloaded = projectSchema.parse(JSON.parse(JSON.stringify(saved)));
  expect(reloaded.game).toEqual(before.game);
  expect(reloaded.entities[0]).toEqual(before.entities[0]);
  expect(reloaded.entities[1]).toMatchObject({
    id: target.id,
    position: target.position,
    rotation: target.rotation,
    scale: target.scale,
    geometry: edit.geometry,
  });

  const nextFetcher = mockProvider();
  await new Response(
    await request(reloaded, {
      selected: undefined,
      prompt: "Polish the Amber Lantern.",
    }),
  ).text();
  expect(nextFetcher).toHaveBeenCalledOnce();
  const next = JSON.parse(
    providerMessages(nextFetcher)[1].content,
  ).customPartShapeInspection;
  expect(next.revision).toBeGreaterThan(initial.revision);
  expect(next.sceneDigest).toBe((await createSceneBinding(reloaded)).digest);
  expect(next.sceneDigest).not.toBe(initial.sceneDigest);
  expect(next.objects[0].silhouette.front).not.toBe(
    initial.objects[0].silhouette.front,
  );
  expect(next.objects[0].parts[0]).toEqual(initial.objects[0].parts[0]);
  expect(next.objects[0].parts[1]).toMatchObject({ index: 1, shape: "lathe" });
  expect(next.objects[0].partClearance.closestPositiveSeparations).toEqual([]);
});

it("measures the object named in the current prompt when another is selected", async () => {
  const fetcher = mockProvider();
  await new Response(
    await request(fixture(), { prompt: "Round the Marked Dial." }),
  ).text();
  expect(fetcher).toHaveBeenCalledOnce();
  const { customPartShapeInspection } = JSON.parse(
    providerMessages(fetcher)[1].content,
  );
  expect(customPartShapeInspection.objects).toMatchObject([
    { entityId: "marked-dial" },
  ]);
});

it("omits first-pass measurements without a single ready custom-part target or on other providers", async () => {
  const project = fixture();
  project.messages = [
    { role: "user", text: "Polish this cap.", entityId: target.id },
  ];
  const singleton = {
    ...project,
    game: undefined,
    entities: [project.entities[1]],
  };
  const oldWorld = projectSchema.parse({
    ...project,
    entities: project.entities.map((entity) => ({
      ...entity,
      geometry: { kind: "rock" },
    })),
  });
  const cases = [
    [blankProject(), { selected: undefined }],
    [oldWorld, {}],
    [
      project,
      {
        selected: undefined,
        prompt: "Create a new lookout called Willow Tower.",
      },
    ],
    [project, { prompt: "Create another Amber Lantern." }],
    [project, { prompt: "Create a new lookout called Willow Tower." }],
    [
      singleton,
      {
        selected: undefined,
        prompt: "Create a new bridge with its deck in oak.",
      },
    ],
    [project, { selected: undefined, prompt: "Create a lake nearby." }],
    [project, { provider: "gateway" as const }],
    [project, { model: "openai/gpt-6-astra" }],
  ] as const;
  for (const [snapshot, options] of cases) {
    const fetcher = mockProvider();
    await new Response(await request(snapshot, options)).text();
    const messages = providerMessages(fetcher);
    expect(messages[0].content).not.toContain("customPartShapeInspection");
    const payload = JSON.parse(messages[1].content);
    expect(payload).not.toHaveProperty("customPartShapeInspection");
    expect(payload.project.game).toEqual(snapshot.game);
  }
  const fetcher = mockProvider();
  await new Response(
    await request(singleton, { selected: undefined, prompt: "Round its cap." }),
  ).text();
  expect(
    JSON.parse(providerMessages(fetcher)[1].content).customPartShapeInspection
      .objects[0].entityId,
  ).toBe(target.id);
});

it("retains the multimodal request shape when a revision-bound image is supplied", async () => {
  const project = fixture();
  const image =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const fetcher = mockProvider();
  await new Response(
    await request(project, {
      capabilities: modelCapabilities(
        { architecture: { input_modalities: ["text", "image"] } },
        "openrouter",
      ),
      reviewImage: {
        projectId: project.id,
        revision: project.revision,
        renderer: "webgl",
        width: 1,
        height: 1,
        image,
      },
    }),
  ).text();
  const messages = providerMessages(fetcher);
  expect(messages[1].content[1]).toEqual({
    type: "image_url",
    image_url: { url: image },
  });
  expect(JSON.parse(messages[1].content[0].text)).not.toHaveProperty(
    "customPartShapeInspection",
  );
});

it("keeps the baseline text and scene when measured context would exceed the provider size limit", async () => {
  const project = fixture();
  const fetcher = mockProvider();
  await new Response(await request(project, { prompt: "Tune." })).text();
  const baseline = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
  baseline.messages[0].content = baseline.messages[0].content.replace(
    ` ${followUpShapeInspectionInstructions}`,
    "",
  );
  const baselineContext = JSON.parse(baseline.messages[1].content);
  delete baselineContext.customPartShapeInspection;
  baseline.messages[1].content = JSON.stringify(baselineContext);
  const baselineBytes = Buffer.byteLength(JSON.stringify(baseline));
  // The instruction and asset policy both include the same multibyte text.
  // The route has its own input limits.
  const prompt =
    "Tune." + "é".repeat(Math.floor((512 * 1024 - baselineBytes - 250) / 4));
  await new Response(await request(project, { prompt })).text();
  expect(fetcher).toHaveBeenCalledTimes(2);
  const bodyBytes = Buffer.byteLength(String(fetcher.mock.calls[1][1]?.body));
  expect(bodyBytes).toBeLessThanOrEqual(512 * 1024);
  expect(bodyBytes).toBeGreaterThan(512 * 1024 - 300);
  const messages = providerMessages(fetcher, 1);
  expect(messages[0].content).not.toContain("customPartShapeInspection");
  const payload = JSON.parse(messages[1].content);
  expect(payload.instruction).toBe(prompt);
  expect(payload.project).toEqual(project);
  expect(payload).not.toHaveProperty("customPartShapeInspection");
});

it("uses the working draft for an existing recovery call without repeating pre-edit measurements", async () => {
  const edit = {
    type: "set_geometry",
    id: target.id,
    geometry: { ...initialGeometry, parts: [support, taperedCap] },
  };
  const fetcher = mockProvider();
  fetcher.mockResolvedValueOnce(
    new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(edit) + "\n" }, finish_reason: "length" }] })}\n\ndata: [DONE]\n\n`,
    ),
  );
  const claim = vi.fn(async () => true);
  const result = await request(fixture(), {
    claimGenerationContinuation: claim,
  });
  const records = (await new Response(result).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(records).toEqual([edit, commit]);
  expect(claim).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(JSON.parse(providerMessages(fetcher)[1].content)).toHaveProperty(
    "customPartShapeInspection",
  );
  const recovery = providerMessages(fetcher, 1);
  expect(JSON.parse(recovery[1].content)).not.toHaveProperty(
    "customPartShapeInspection",
  );
  expect(
    JSON.parse(recovery.at(-1).content).project.entities[1].geometry,
  ).toEqual(edit.geometry);
});

it("honors cancellation during measurement before requesting inference", async () => {
  const fetcher = mockProvider();
  const controller = new AbortController();
  const pending = request(fixture(), { signal: controller.signal });
  controller.abort(new Error("Stop requested"));
  await expect(pending).rejects.toThrow("Stop requested");
  expect(fetcher).not.toHaveBeenCalled();
});

it("rejects stale selections and ambiguous named edits before model dispatch", async () => {
  for (const options of [
    { selected: "missing" },
    {
      selected: undefined,
      prompt: "Adjust the Amber Lantern and the Marked Dial.",
    },
  ]) {
    const fetcher = mockProvider();
    await expect(request(fixture(), options)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  }
});
