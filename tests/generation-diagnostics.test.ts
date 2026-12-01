import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { blankProject, commandSchema } from "../src/lib/protocol";
import {
  ChatGPTGenerationError,
  generationDiagnostic,
  ProviderStreamError,
  SceneProtocolError,
} from "../src/lib/generation-diagnostics";
import { generateCommands } from "../src/lib/server/generation";
import { parseBrowserModelRecipe } from "../src/lib/browser-modeling";

const allowedCodes = new Set([
  "invalid_type",
  "too_big",
  "too_small",
  "invalid_format",
  "not_multiple_of",
  "unrecognized_keys",
  "invalid_union",
  "invalid_key",
  "invalid_element",
  "invalid_value",
  "custom",
]);

describe("generation diagnostics", () => {
  it("bounds provider status and discards arbitrary messages and metadata", () => {
    for (const code of ["private-secret", 200, 600, 429.5, null]) {
      const error = new ProviderStreamError({
        code,
        message: "private-secret",
        metadata: { token: "private-secret" },
      });
      expect(generationDiagnostic(error)?.diagnostic.providerStatus).toBeNull();
      expect(JSON.stringify(error)).not.toContain("private-secret");
    }
  });

  it("normalizes malformed typed ChatGPT metadata before serialization", () => {
    const error = new ChatGPTGenerationError(
      "private-stage" as never,
      "private-reason" as never,
      {
        sceneDiagnostic: {
          code: "INVALID_SCENE_UPDATE",
          diagnostic: {
            operation: 1,
            issues: [
              {
                code: "private-code",
                path: ["private-id"],
                reason: "private-reason",
              },
            ],
            protocolSubreason: "private-protocol-detail" as never,
          },
        },
      },
    );
    Object.assign(error, { rpcCode: "private-rpc-code" });
    expect(generationDiagnostic(error)).toEqual({
      code: "INVALID_SCENE_UPDATE",
      diagnostic: {
        operation: 0,
        issues: [{ code: "custom", path: ["?"] }],
        protocolSubreason: "unclassified",
        stage: "stream",
        reason: "unknown",
      },
    });
    expect(JSON.stringify(generationDiagnostic(error))).not.toContain(
      "private",
    );
  });

  it("preserves only allowlisted protocol subreasons in scene diagnostics", () => {
    const safe = generationDiagnostic(
      new SceneProtocolError(null, {
        protocolSubreason: "command-apply-rejected",
        message: "private entity details",
      }),
      3,
    );
    expect(safe?.diagnostic.protocolSubreason).toBe("command-apply-rejected");
    expect(JSON.stringify(safe)).not.toContain("private entity details");

    const unknown = generationDiagnostic(
      new SceneProtocolError(null, {
        protocolSubreason: "private-raw-response" as never,
      }),
    );
    expect(unknown?.diagnostic.protocolSubreason).toBe("unclassified");
    expect(JSON.stringify(unknown)).not.toContain("private-raw-response");

    const hosted = generationDiagnostic(
      new ChatGPTGenerationError("stream", "callback-validation", {
        sceneDiagnostic: {
          code: "INVALID_SCENE_PROTOCOL",
          diagnostic: {
            operation: 3,
            issues: [],
            protocolSubreason: "command-apply-rejected",
          },
        },
      }),
    );
    expect(hosted?.diagnostic.protocolSubreason).toBe("command-apply-rejected");
  });

  it("records a provider stream status without exposing upstream payloads", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          `data: ${JSON.stringify({ error: { code: 429, message: "private-secret", metadata: { raw: "private-secret" } } })}\n\n`,
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    const stream = await generateCommands({
      provider: "openrouter",
      model: "test-model",
      key: "test-key",
      prompt: "make a shape",
      project: blankProject(),
      signal: new AbortController().signal,
    });
    const record = JSON.parse(await new Response(stream).text());
    expect(record.code).toBe("PROVIDER_STREAM_ERROR");
    expect(record.diagnostic).toEqual({
      operation: 0,
      issues: [],
      providerStatus: 429,
      finishReason: null,
    });
    expect(JSON.stringify(record)).not.toContain("private-secret");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reports bounded schema paths for a malformed nested recipe", () => {
    let error: unknown;
    try {
      commandSchema.parse({
        type: "set_geometry",
        id: "shape",
        geometry: {
          kind: "generated",
          detail: "refined",
          job: {
            backend: "browser-manifold",
            recipe: {
              version: 1,
              revision: 0,
              output: "profile",
              nodes: [
                {
                  id: "profile",
                  kind: "extrude",
                  profile: [
                    [0, 0],
                    [1, 0],
                    [0, 1],
                    [0, 0],
                  ],
                  depth: 1,
                },
              ],
            },
          },
        },
      });
    } catch (caught) {
      error = caught;
    }
    const diagnostic = generationDiagnostic(error);
    expect(diagnostic?.code).toBe("INVALID_SCENE_UPDATE");
    expect(diagnostic?.diagnostic.operation).toBe(0);
    expect(diagnostic?.diagnostic.issues.length).toBeGreaterThan(0);
    expect(diagnostic?.diagnostic.issues.length).toBeLessThanOrEqual(8);
    expect(diagnostic?.diagnostic.issues).toContainEqual({
      code: "custom",
      path: ["geometry", "job", "recipe", "nodes", 0, "profile"],
    });
    for (const issue of diagnostic?.diagnostic.issues ?? []) {
      expect(allowedCodes.has(issue.code)).toBe(true);
      expect(issue.path.length).toBeLessThanOrEqual(12);
      for (const segment of issue.path)
        if (typeof segment === "number")
          expect(segment).toBeLessThanOrEqual(255);
    }
  });

  it("replaces unknown paths and never exposes issue messages, values, or keys", () => {
    const error = new z.ZodError([
      {
        code: "custom",
        path: ["geometry", "recipe", "privateApiKey", "secretField"],
        message: "do-not-leak-this-message-or-value",
      },
    ]);
    const diagnostic = generationDiagnostic(error);
    expect(diagnostic).toEqual({
      code: "INVALID_SCENE_UPDATE",
      diagnostic: {
        operation: 0,
        issues: [{ code: "custom", path: ["geometry", "recipe", "?", "?"] }],
      },
    });
    expect(JSON.stringify(diagnostic)).not.toContain("privateApiKey");
    expect(JSON.stringify(diagnostic)).not.toContain("do-not-leak");
  });

  it("distinguishes duplicate and unreachable browser recipe nodes with safe reasons", () => {
    const duplicate = {
      version: 1,
      revision: 0,
      output: "root",
      nodes: [
        { id: "root", kind: "box", size: [1, 1, 1] },
        { id: "root", kind: "sphere", radius: 1 },
      ],
    };
    const unreachable = {
      version: 1,
      revision: 0,
      output: "root",
      nodes: [
        { id: "root", kind: "box", size: [1, 1, 1] },
        { id: "orphan", kind: "sphere", radius: 1 },
      ],
    };
    let duplicateError: unknown;
    let unreachableError: unknown;
    try {
      parseBrowserModelRecipe(duplicate);
    } catch (error) {
      duplicateError = error;
    }
    try {
      parseBrowserModelRecipe(unreachable);
    } catch (error) {
      unreachableError = error;
    }

    expect(
      generationDiagnostic(duplicateError)?.diagnostic.issues,
    ).toContainEqual({
      code: "custom",
      path: ["nodes", 1, "id"],
      reason: "duplicate_recipe_node_id",
    });
    expect(
      generationDiagnostic(unreachableError)?.diagnostic.issues,
    ).toContainEqual({
      code: "custom",
      path: ["nodes", 1, "id"],
      reason: "unreachable_recipe_node",
    });
  });

  it("allowlists diagnostic reasons and never exposes arbitrary issue params", () => {
    const error = new z.ZodError([
      {
        code: "custom",
        path: ["geometry", "recipe"],
        message: "private message",
        params: {
          diagnosticReason: "private_reason",
          token: "provider-secret",
        },
      } as never,
    ]);
    const diagnostic = generationDiagnostic(error);
    expect(diagnostic?.diagnostic.issues).toEqual([
      { code: "custom", path: ["geometry", "recipe"] },
    ]);
    expect(JSON.stringify(diagnostic)).not.toContain("private_reason");
    expect(JSON.stringify(diagnostic)).not.toContain("provider-secret");
  });

  it("recurses unions with bounded depth and prioritizes deeper issues", () => {
    const issue = {
      code: "invalid_union",
      path: ["geometry"],
      errors: Array.from({ length: 20 }, (_, branch) => [
        {
          code: "invalid_type",
          path: ["job", branch, "recipe", "nodes", branch, "profile"],
          message: "private union detail",
        },
      ]),
      message: "private union detail",
    };
    const diagnostic = generationDiagnostic(new z.ZodError([issue as never]));
    expect(diagnostic?.diagnostic.issues).toHaveLength(8);
    expect(diagnostic?.diagnostic.issues[0].path.length).toBeGreaterThan(1);
    expect(
      diagnostic?.diagnostic.issues.every(
        (entry) =>
          entry.path.length <= 12 && !JSON.stringify(entry).includes("private"),
      ),
    ).toBe(true);
  });

  it("identifies malformed JSON without exposing parser text", () => {
    let error: unknown;
    try {
      JSON.parse('{"profile":"secret-value"');
    } catch (caught) {
      error = caught;
    }
    expect(generationDiagnostic(error)).toEqual({
      code: "INVALID_SCENE_JSON",
      diagnostic: { operation: 0, issues: [] },
    });
    expect(generationDiagnostic(new Error("private"))).toBeUndefined();
  });

  it("sanitizes a typed ChatGPT cause before serializing its safe metadata", () => {
    const diagnostic = generationDiagnostic(
      new ChatGPTGenerationError("stream", "callback-validation", {
        rpcCode: 401,
        sceneDiagnostic: {
          code: "INVALID_SCENE_UPDATE",
          diagnostic: {
            operation: 99,
            issues: [
              {
                code: "private-code",
                path: ["privateField"],
                reason: "private-reason",
              },
            ],
            raw: "provider-secret",
          },
          raw: "access_token=private-secret",
        } as never,
      }),
      3,
    );
    expect(diagnostic).toEqual({
      code: "INVALID_SCENE_UPDATE",
      diagnostic: {
        operation: 3,
        issues: [{ code: "custom", path: ["?"] }],
        stage: "stream",
        reason: "callback-validation",
        rpcCode: 401,
      },
    });
    expect(JSON.stringify(diagnostic)).not.toContain("private");
  });

  it("records the attempted malformed command before a later terminal frame", async () => {
    const reservations = Array.from({ length: 3 }, (_, index) => ({
      type: "reserve_entity" as const,
      entity: {
        id: `seed-${index}`,
        label: `Seed ${index}`,
        position: [index, 0, 0] as [number, number, number],
        scale: [1, 1, 1] as [number, number, number],
        color: "#88aa55",
        stage: "seed" as const,
      },
    }));
    const content =
      reservations.map((command) => JSON.stringify(command)).join("\n") +
      '\n{"type":"reserve_entity"\n';
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          [
            `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}`,
            "",
            `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}`,
            "",
            "data: [DONE]",
            "",
          ].join("\n"),
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    const stream = await generateCommands({
      provider: "gateway",
      model: "test-model",
      key: "test-key",
      prompt: "make a shape",
      project: blankProject(),
      signal: new AbortController().signal,
    });
    const records = (await new Response(stream).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(records.slice(0, 3)).toEqual(reservations);
    expect(records[3]).toMatchObject({
      code: "INVALID_SCENE_JSON",
      diagnostic: {
        operation: 4,
        issues: [],
        finishReason: null,
      },
    });
  });

  it.each([
    ["length", "TRUNCATED_SCENE_STREAM"],
    ["stop", "INVALID_SCENE_JSON"],
    ["private-provider-reason", "INVALID_SCENE_JSON"],
  ] as const)(
    "distinguishes a %s finish from malformed scene JSON",
    async (finishReason, code) => {
      vi.stubGlobal(
        "fetch",
        async () =>
          new Response(
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: { content: '{"type":"reserve_entity"' },
                  finish_reason: finishReason,
                },
              ],
            })}\n\ndata: [DONE]\n\n`,
            { headers: { "Content-Type": "text/event-stream" } },
          ),
      );
      const stream = await generateCommands({
        provider: "gateway",
        model: "test-model",
        key: "test-key",
        prompt: "make a shape",
        project: blankProject(),
        signal: new AbortController().signal,
      });
      const record = JSON.parse(await new Response(stream).text());
      expect(record.code).toBe(code);
      expect(record.diagnostic).toEqual({
        operation: 1,
        issues: [],
        finishReason:
          finishReason === "private-provider-reason" ? "other" : finishReason,
      });
      expect(JSON.stringify(record)).not.toContain("private-provider-reason");
    },
  );

  it("classifies a valid but unappliable command as protocol failure", async () => {
    const reservation = {
      type: "reserve_entity",
      entity: {
        id: "existing-object",
        label: "Existing object",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#88aa55",
        stage: "seed",
      },
    };
    const command = {
      type: "set_material",
      id: "missing-object",
      color: "#ffffff",
    };
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  content: `${JSON.stringify(reservation)}\n${JSON.stringify(command)}\n`,
                },
                finish_reason: "stop",
              },
            ],
          })}\n\ndata: [DONE]\n\n`,
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    const stream = await generateCommands({
      provider: "gateway",
      model: "test-model",
      key: "test-key",
      prompt: "make a shape",
      project: blankProject(),
      signal: new AbortController().signal,
    });
    const records = (await new Response(stream).text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(records[0]).toMatchObject({ type: "reserve_entity" });
    const record = records[1];
    expect(record.code).toBe("INVALID_SCENE_PROTOCOL");
    expect(record.diagnostic).toEqual({
      operation: 2,
      issues: [],
      commandType: "set_material",
      protocolSubreason: "command-apply-rejected",
      finishReason: "stop",
    });
    expect(record.error).toContain("could not be applied");
    expect(JSON.stringify(record)).not.toContain("missing-object");
  });

  it("bounds the operation count independently of issue details", () => {
    const error = new z.ZodError([
      { code: "custom", path: [], message: "private" },
    ]);
    expect(generationDiagnostic(error, -4)?.diagnostic.operation).toBe(0);
    expect(generationDiagnostic(error, 1.9)?.diagnostic.operation).toBe(1);
    expect(generationDiagnostic(error, 999)?.diagnostic.operation).toBe(251);
  });

  it("adds only the bounded diagnostic to invalid scene NDJSON", async () => {
    const command = {
      type: "set_geometry",
      id: "shape",
      geometry: {
        kind: "generated",
        detail: "refined",
        job: {
          backend: "browser-manifold",
          recipe: {
            version: 1,
            revision: 0,
            output: "profile",
            nodes: [
              {
                id: "profile",
                kind: "extrude",
                profile: [
                  [0, 0],
                  [1, 0],
                  [0, 1],
                ],
                depth: 1,
                privateApiKey: "provider-secret",
              },
            ],
          },
        },
      },
    };
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: `${JSON.stringify(command)}\n` }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    const stream = await generateCommands({
      provider: "gateway",
      model: "test-model",
      key: "test-key",
      prompt: "make a shape",
      project: blankProject(),
      signal: new AbortController().signal,
    });
    const record = JSON.parse(await new Response(stream).text());
    expect(record.error).toBe(
      "The model returned a scene change that could not be applied.",
    );
    expect(record.code).toBe("INVALID_SCENE_UPDATE");
    expect(record.diagnostic.operation).toBe(1);
    expect(record.diagnostic.finishReason).toBe("stop");
    expect(JSON.stringify(record)).not.toContain("privateApiKey");
    expect(JSON.stringify(record)).not.toContain("provider-secret");
  });
});
