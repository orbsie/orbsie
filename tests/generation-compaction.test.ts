import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankProject, projectSchema } from "../src/lib/protocol";
import { generateCommands } from "../src/lib/server/generation";
import { DEEPSEEK_FLASH_1017_MODEL } from "../src/lib/server/free-provider-config";

const commit = { type: "commit_revision", message: "Ready." };
const historicalText = "Earlier unrelated conversation about a sundial.";
const originalBrief = "Build an original sandstone tower.";
const tower = {
  id: "tower",
  label: "Tower",
  position: [0, 1, 0],
  scale: [1, 1, 1],
  color: "#ba936a",
  stage: "seed",
};
const reserve = { type: "reserve_entity", entity: tower };
const finishTower = {
  type: "set_geometry",
  id: tower.id,
  geometry: { kind: "platform", detail: "refined" },
};
const labelTower = {
  type: "set_label",
  id: tower.id,
  label: "Sandstone Tower",
};
const plan = {
  type: "authoring_plan",
  version: 1,
  intent: "object",
  requirements: [{ id: "ready", kind: "ready-entities", targets: [tower.id] }],
  steps: [
    {
      id: "place",
      summary: "Place the tower",
      targets: [tower.id],
      dependsOn: [],
      requirements: ["ready"],
    },
    {
      id: "finish",
      summary: "Finish the tower",
      targets: [tower.id],
      dependsOn: ["place"],
      requirements: ["ready"],
    },
  ],
};
const checkpoint = { type: "authoring_step", version: 1, stepId: "place" };

function providerRound(content: string, finishReason: "stop" | "length") {
  return new Response(
    `data: ${JSON.stringify({
      choices: [{ delta: { content }, finish_reason: finishReason }],
    })}\n\ndata: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } },
  );
}

function ndjson(...records: unknown[]) {
  return records.map((record) => JSON.stringify(record) + "\n").join("");
}

function mockProvider(...rounds: Response[]) {
  const fetcher = vi.fn<typeof fetch>();
  for (const round of rounds) fetcher.mockResolvedValueOnce(round);
  fetcher.mockRejectedValue(Error("Unexpected extra inference request."));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

type Options = Parameters<typeof generateCommands>[0];
async function run(options: Partial<Options> = {}) {
  const project = {
    ...blankProject(),
    messages: [{ role: "assistant" as const, text: historicalText }],
  };
  const stream = await generateCommands({
    provider: "openrouter",
    model: "openai/gpt-6-astra",
    key: "synthetic-test-key",
    prompt: originalBrief,
    project,
    signal: new AbortController().signal,
    keepaliveIntervalMs: 0,
    ...options,
  });
  const output = await new Response(stream).text();
  return output
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function requestBody(fetcher: ReturnType<typeof mockProvider>, index: number) {
  return JSON.parse(String(fetcher.mock.calls[index][1]?.body));
}

beforeEach(() => {
  vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "");
  vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "4096");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each(["ndjson", "json-object"] as const)(
  "asks for a first-entry build plan in %s and still accepts valid unplanned output",
  async (outputFormat) => {
    const commands = [reserve, finishTower, commit];
    const content =
      outputFormat === "ndjson"
        ? ndjson(...commands)
        : JSON.stringify({ commands });
    const fetcher = mockProvider(providerRound(content, "stop"));
    const records = await run({
      authoringPlan: true,
      authoringCheckpoints: true,
      outputFormat,
    });
    const guidance = requestBody(fetcher, 0).messages[0].content;
    expect(guidance).toContain(
      "New games and multi-step worlds or detailed models must begin with one compact authoring_plan",
    );
    expect(guidance).toContain(
      outputFormat === "ndjson"
        ? "first non-note NDJSON line"
        : "first non-note entry",
    );
    expect(guidance).toContain("A plan is optional for small edits.");
    expect(guidance).toContain("After finishing a whole planned step");
    expect(records.map(({ type }) => type)).toEqual(
      commands.map(({ type }) => type),
    );
  },
);

describe("output-limit compaction", () => {
  it("compacts Astra NDJSON twice and keeps each accepted reservation and checkpoint once", async () => {
    const fetcher = mockProvider(
      providerRound(
        ndjson(plan, reserve, checkpoint) + '{"type":"set_mater',
        "length",
      ),
      providerRound(
        ndjson(reserve, finishTower) + '{"type":"commit_revi',
        "length",
      ),
      providerRound(ndjson(labelTower, commit), "stop"),
    );
    const claim = vi
      .fn(async () => ({ remainingReviewCalls: 2 }))
      .mockResolvedValueOnce({ remainingReviewCalls: 3 });
    const completion = vi.fn();
    const records = await run({
      authoringPlan: true,
      authoringCheckpoints: true,
      claimOutputContinuation: claim,
      lifecycle: { onComplete: completion },
    });
    expect(records.map(({ type }) => type)).toEqual([
      "authoring_plan",
      "reserve_entity",
      "authoring_step",
      "generation_compaction",
      "set_geometry",
      "generation_compaction",
      "set_label",
      "commit_revision",
    ]);
    expect(
      records.filter(({ type }) => type === "generation_compaction"),
    ).toEqual([
      {
        type: "generation_compaction",
        version: 1,
        attempt: 1,
        remainingReviewCalls: 3,
      },
      {
        type: "generation_compaction",
        version: 1,
        attempt: 2,
        remainingReviewCalls: 2,
      },
    ]);
    expect(completion).toHaveBeenCalledOnce();
    expect(completion.mock.calls[0][0].project.entities).toMatchObject([
      { id: tower.id, label: labelTower.label, stage: "ready" },
    ]);
    expect(claim).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(claim.mock.invocationCallOrder[0]).toBeLessThan(
      fetcher.mock.invocationCallOrder[1],
    );
    expect(claim.mock.invocationCallOrder[1]).toBeLessThan(
      fetcher.mock.invocationCallOrder[2],
    );
    expect(requestBody(fetcher, 0).messages[1].content).toContain(
      historicalText,
    );
    for (const [index, stage] of [
      [1, "seed"],
      [2, "ready"],
    ] as const) {
      const body = requestBody(fetcher, index);
      expect(body.max_tokens).toBe(4096);
      expect(body.messages.map(({ role }: { role: string }) => role)).toEqual([
        "system",
        "user",
      ]);
      expect(body.messages[0].content).not.toContain(
        "must begin with one compact authoring_plan",
      );
      const input = JSON.parse(body.messages[1].content);
      expect(input).toMatchObject({
        instruction: originalBrief,
        continuation: {
          reason: "output-limit",
          acceptedCommands: index,
          plan: { intent: "object" },
          outstandingStepIds: ["finish"],
        },
        project: { entities: [{ id: tower.id, stage }], messages: [] },
      });
      expect(input).not.toHaveProperty("recentConversation");
      expect(body.messages[1].content).not.toContain(historicalText);
      expect(body.messages[1].content).not.toContain("set_mater");
    }
  });

  it("restarts a strict Astra JSON envelope without carrying over its starting snapshot or partial command", async () => {
    const project = projectSchema.parse({
      ...blankProject(),
      messages: [{ role: "assistant", text: historicalText }],
      entities: [{ ...tower, stage: "ready", label: "Initial tower name" }],
    });
    const fetcher = mockProvider(
      providerRound(
        `{"commands":[${JSON.stringify(labelTower)},{"type":"set_label","label":"Unfinished`,
        "length",
      ),
      providerRound(JSON.stringify({ commands: [commit] }), "stop"),
    );
    const claim = vi.fn(async () => true);
    const records = await run({
      project,
      outputFormat: "json-schema-strict",
      claimOutputContinuation: claim,
    });
    expect(records).toEqual([
      labelTower,
      { type: "generation_compaction", version: 1, attempt: 1 },
      commit,
    ]);
    const repaired = requestBody(fetcher, 1);
    expect(repaired.response_format).toEqual(
      requestBody(fetcher, 0).response_format,
    );
    expect(repaired.messages[0].content).toContain("strict wire schema");
    expect(repaired.messages[1].content).not.toMatch(
      /Initial tower name|Unfinished|unrelated conversation/,
    );
    expect(
      JSON.parse(repaired.messages[1].content).project.entities,
    ).toMatchObject([{ id: tower.id, label: labelTower.label }]);
  });

  it("keeps the original selected scope and rejects a continuation outside it", async () => {
    const project = projectSchema.parse({
      ...blankProject(),
      entities: [
        { ...tower, stage: "ready" },
        { ...tower, id: "other", label: "Other", stage: "ready" },
      ],
    });
    const material = { type: "set_material", id: tower.id, color: "#ffaa44" };
    const fetcher = mockProvider(
      providerRound(ndjson(material), "length"),
      providerRound(ndjson({ ...material, id: "other" }, commit), "stop"),
    );
    const records = await run({
      project,
      selected: tower.id,
      prompt: "Paint this tower orange.",
      claimOutputContinuation: async () => true,
    });
    expect(records.slice(0, 2)).toMatchObject([
      material,
      { type: "generation_compaction" },
    ]);
    expect(records.at(-1)).toMatchObject({
      diagnostic: { protocolSubreason: "asset-policy-rejected" },
    });
    expect(records).not.toContainEqual({ ...material, id: "other" });
    expect(
      records.some(({ type }) => type === "generation_continuation_paused"),
    ).toBe(false);
    expect(records).not.toContainEqual(commit);
    expect(
      JSON.parse(requestBody(fetcher, 1).messages[1].content),
    ).toMatchObject({
      selectedEntityId: tower.id,
      editScope: {
        targetId: tower.id,
        entityIds: [tower.id],
        intent: "material",
      },
    });
  });

  it("stops at two claimed continuations even if every response exhausts its allowance", async () => {
    const fetcher = mockProvider(
      providerRound(ndjson(reserve), "length"),
      providerRound(ndjson(finishTower), "length"),
      providerRound(ndjson(labelTower), "length"),
    );
    const claim = vi.fn(async () => true);
    const records = await run({ claimOutputContinuation: claim });
    expect(claim).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(
      records
        .filter(({ type }) => type === "generation_compaction")
        .map(({ attempt }) => attempt),
    ).toEqual([1, 2]);
    expect(records.at(-1)).toMatchObject({ failure: "output-limit" });
    expect(records.at(-2)).toEqual({
      type: "generation_continuation_paused",
      version: 1,
      attempts: 2,
    });
  });

  it("uses the second and final extra request after a DeepSeek scene repair", async () => {
    const fetcher = mockProvider(
      providerRound(ndjson(reserve), "stop"),
      providerRound(ndjson(finishTower), "length"),
      providerRound(ndjson(labelTower), "length"),
    );
    const claimRepair = vi.fn(async () => true);
    const claimOutput = vi.fn(async () => true);
    const records = await run({
      model: DEEPSEEK_FLASH_1017_MODEL,
      claimGenerationContinuation: claimRepair,
      claimOutputContinuation: claimOutput,
    });
    expect(claimRepair).toHaveBeenCalledOnce();
    expect(claimOutput).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(
      records.filter(({ type }) => type === "generation_compaction"),
    ).toEqual([{ type: "generation_compaction", version: 1, attempt: 1 }]);
    expect(records.at(-1)).toMatchObject({ failure: "output-limit" });
    expect(records.at(-2)).toEqual({
      type: "generation_continuation_paused",
      version: 1,
      attempts: 1,
    });
  });

  it.each(["denied", "disabled", "aborted"] as const)(
    "never makes a provider request when continuation is %s",
    async (status) => {
      const fetcher = mockProvider(providerRound(ndjson(reserve), "length"));
      const abort = new AbortController();
      if (status === "disabled")
        vi.stubEnv("ORBSIE_GENERATION_CONTINUATIONS", "0");
      const claim = vi.fn(async () => {
        if (status === "aborted") abort.abort();
        return status !== "denied";
      });
      const legacy = vi.fn(async () => true);
      const records = await run({
        model: DEEPSEEK_FLASH_1017_MODEL,
        claimOutputContinuation: claim,
        claimGenerationContinuation: legacy,
        signal: abort.signal,
      });
      expect(fetcher).toHaveBeenCalledOnce();
      expect(claim).toHaveBeenCalledTimes(status === "disabled" ? 0 : 1);
      expect(legacy).not.toHaveBeenCalled();
      expect(records.some(({ type }) => type === "generation_compaction")).toBe(
        false,
      );
      if (status === "denied")
        expect(records.at(-2)).toEqual({
          type: "generation_continuation_paused",
          version: 1,
          attempts: 0,
        });
      else
        expect(
          records.some(({ type }) => type === "generation_continuation_paused"),
        ).toBe(false);
      if (status !== "aborted")
        expect(records.at(-1)).toMatchObject({ failure: "output-limit" });
    },
  );

  it.each(["ndjson", "json-schema-strict"] as const)(
    "commits a complete %s response ending at the cap without replay",
    async (format) => {
      const content =
        format === "ndjson"
          ? ndjson(commit)
          : JSON.stringify({ commands: [commit] });
      const fetcher = mockProvider(providerRound(content, "length"));
      const claim = vi.fn(async () => true);
      const records = await run({
        outputFormat: format,
        claimOutputContinuation: claim,
      });
      expect(records).toEqual([commit]);
      expect(claim).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledOnce();
    },
  );

  it("does not report a resumable output cap for a failed continuation transport", async () => {
    const fetcher = mockProvider(providerRound(ndjson(reserve), "length"));
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const claim = vi.fn(async () => true);
    const records = await run({ claimOutputContinuation: claim });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(claim).toHaveBeenCalledOnce();
    expect(records.at(-1)).toMatchObject({ failure: "provider-error" });
    expect(
      records.some(({ type }) => type === "generation_continuation_paused"),
    ).toBe(false);
  });

  it("pauses before charging when the accepted scene outgrows the compact request limit", async () => {
    const densePart = {
      shape: "lathe",
      profile: Array.from({ length: 32 }, (_, index) => [
        Math.PI / (index + 1),
        Math.E * index,
      ]),
      position: [0, 0, 0],
      scale: [1, 1, 1],
      color: "#ba936a",
    };
    const geometry = {
      kind: "custom",
      detail: "refined",
      parts: Array(32).fill(densePart),
    };
    const accepted = Array.from({ length: 18 }, (_, index) => {
      const id = `tower-${index}`;
      return [
        { ...reserve, entity: { ...tower, id } },
        { ...finishTower, id, geometry },
      ];
    }).flat();
    const content = accepted
      .map(
        (record) =>
          `data: ${JSON.stringify({ choices: [{ delta: { content: ndjson(record) } }] })}\n\n`,
      )
      .join("");
    const fetcher = mockProvider(
      new Response(
        content +
          'data: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
      ),
    );
    const claim = vi.fn(async () => true);
    const records = await run({ claimOutputContinuation: claim });
    expect(
      Buffer.byteLength(String(fetcher.mock.calls[0][1]?.body)),
    ).toBeLessThan(512 * 1024);
    expect(records.filter(({ type }) => type === "set_geometry")).toHaveLength(
      18,
    );
    expect(records.at(-2)).toEqual({
      type: "generation_continuation_paused",
      version: 1,
      attempts: 0,
    });
    expect(records.at(-1)).toMatchObject({ failure: "output-limit" });
    expect(claim).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
