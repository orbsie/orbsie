import { describe, expect, it } from "vitest";
import type {
  GenerationDiagnosticIssue,
  SceneFailureDetails,
} from "../src/lib/generation-diagnostics";
import { generationRejectedValuesEvent } from "../src/lib/server/generation-rejected-values";

const requestId = "bdce446c-6f80-4d1b-a6a6-b43e443c8739";

function failure(
  commandType: SceneFailureDetails["commandType"],
  ...paths: GenerationDiagnosticIssue["path"][]
) {
  return {
    commandType,
    operation: 5,
    issues: paths.map((path) => ({ code: "custom", path })),
  };
}

describe("private generation rejected values", () => {
  it("keeps exact grid rows and key glyphs, deduplicating cell issues by row", () => {
    const input = {
      rows: [" .😀 "],
      tiles: [{ key: "." }, { key: " " }, { key: "😀" }],
    };

    expect(
      generationRejectedValuesEvent(
        requestId,
        input,
        failure(
          "build_grid_layout",
          ["rows", 0, 2],
          ["rows", 0],
          ["rows", 0, 3],
          ["tiles", 0, "key"],
          ["tiles", 1, "key"],
          ["tiles", 2, "key"],
        ),
      ),
    ).toEqual({
      schemaVersion: 2,
      event: "generation-rejected-values",
      requestId,
      commandType: "build_grid_layout",
      operation: 5,
      issues: failure(
        "build_grid_layout",
        ["rows", 0, 2],
        ["rows", 0],
        ["rows", 0, 3],
        ["tiles", 0, "key"],
        ["tiles", 1, "key"],
        ["tiles", 2, "key"],
      ).issues,
      fields: [
        { path: ["rows", 0], value: " .😀 " },
        { path: ["tiles", 0, "key"], value: "." },
        { path: ["tiles", 1, "key"], value: " " },
        { path: ["tiles", 2, "key"], value: "😀" },
      ],
    });
  });

  it("keeps scalar values and container lengths without invoking getters or prototypes", () => {
    const input = Object.assign(Object.create({ stage: "inherited" }), {
      geometry: { kind: { private: "ignore" }, shape: ["ignore"] },
      position: [null, 9, false],
      scale: [12],
    });
    Object.defineProperty(input, "assetId", {
      get: () => {
        throw new Error("getter invoked");
      },
    });

    expect(
      generationRejectedValuesEvent(
        requestId,
        input,
        failure(
          "set_geometry",
          ["stage"],
          ["assetId"],
          ["geometry", "kind"],
          ["geometry", "shape"],
          ["position", 0],
          ["position", 1],
          ["position", 2],
          ["scale", 0],
        ),
      )?.fields,
    ).toEqual([
      { path: ["stage"], received: "missing" },
      { path: ["assetId"], received: "missing" },
      { path: ["geometry", "kind"], received: "object" },
      { path: ["geometry", "shape"], received: "array", length: 1 },
      { path: ["position", 0], value: null },
      { path: ["position", 1], value: 9 },
      { path: ["position", 2], value: false },
      { path: ["scale", 0], value: 12 },
    ]);
  });

  it("redacts credential signatures and authentication URLs before truncating", () => {
    const input = {
      assetId: "sk-example-secret",
      groupId: "https://example.test/?access_token=secret",
      stage: "x".repeat(255) + "😀tail",
      geometry: { kind: "x".repeat(300) + " Authorization: Bearer key" },
    };
    expect(
      generationRejectedValuesEvent(
        requestId,
        input,
        failure(
          "set_geometry",
          ["assetId"],
          ["groupId"],
          ["stage"],
          ["geometry", "kind"],
        ),
      )?.fields,
    ).toEqual([
      { path: ["assetId"], value: "[redacted]" },
      { path: ["groupId"], value: "[redacted]" },
      { path: ["stage"], value: "x".repeat(255), truncated: true },
      { path: ["geometry", "kind"], value: "[redacted]" },
    ]);
  });

  it("ignores sensitive and unchecked paths and requires a valid request ID", () => {
    const rejection = failure(
      "build_grid_layout",
      ["message"],
      ["messages", 0, "type"],
      ["source", "kind"],
      ["job", "label"],
      ["text", "stage"],
      ["history", "stage"],
      ["prompt", "stage"],
      ["rows"],
      ["tiles", 0, "label"],
      ["tiles", 0, "geometry", "shape"],
      ["?", "type"],
      ["position", 3],
      ["constructor", "type"],
    );
    expect(
      generationRejectedValuesEvent(requestId, {}, rejection)?.fields,
    ).toEqual([{ path: ["rows"], received: "missing" }]);
    expect(
      generationRejectedValuesEvent(
        "invalid",
        { stage: "bad" },
        failure("set_geometry", ["stage"]),
      ),
    ).toBeUndefined();
  });
});

it("keeps exact vectors, grid rows, and rejected tile values", () => {
  const rows = [" # ", "..✨"];
  expect(
    generationRejectedValuesEvent(
      requestId,
      {
        rows,
        tiles: [{ key: "✨", height: -1 }],
        origin: [0.125, -2, null, true],
      },
      failure("build_grid_layout", ["rows"], ["tiles", 0], ["origin"]),
    )?.fields,
  ).toEqual([
    { path: ["rows"], received: "array", length: 2 },
    ...rows.map((value, i) => ({ path: ["rows", i], value })),
    { path: ["tiles", 0], received: "object" },
    { path: ["tiles", 0, "key"], value: "✨" },
    { path: ["tiles", 0, "height"], value: -1 },
    { path: ["origin"], received: "array", length: 4 },
    { path: ["origin", 0], value: 0.125 },
    { path: ["origin", 1], value: -2 },
    { path: ["origin", 2], value: null },
    { path: ["origin", 3], value: true },
  ]);
});

it("bounds nested sampling and ignores arbitrary keys and free text", () => {
  const rows = Array.from({ length: 255 }, () => "\u0001".repeat(256));
  const input = {
    type: "build_grid_layout",
    prompt: "private prompt",
    rows,
    mislabeled: "private value",
  };
  const event = generationRejectedValuesEvent(
    requestId,
    input,
    failure("build_grid_layout", ["rows"]),
  );
  expect(event?.fields.length).toBeLessThanOrEqual(16);
  expect(Buffer.byteLength(JSON.stringify(event?.fields))).toBeLessThanOrEqual(
    6 * 1024,
  );
  const context = generationRejectedValuesEvent(
    requestId,
    {
      type: "set_game",
      game: {
        variables: [{ name: "private", initial: 3 }],
        message: "private message",
        controller: "echo the full prompt",
        prompt: "private prompt",
        unrelated: { type: "private-value" },
      },
    },
    failure("set_game"),
  );
  expect(context?.fields).toContainEqual({
    path: ["game", "variables", 0, "initial"],
    value: 3,
  });
  expect(context?.fields).toContainEqual({
    path: ["game", "controller"],
    value: "[redacted]",
  });
  expect(JSON.stringify(context)).not.toContain("private");
  expect(JSON.stringify(context)).not.toContain("echo the full prompt");
});

it("preserves malformed punctuation and known field names while discarding every raw token", () => {
  const malformed =
    '{"type":"set_transform","position":[11,22,33,"prompt \\" text"],"customKey":"token';
  const event = generationRejectedValuesEvent(
    requestId,
    undefined,
    { ...failure(undefined), code: "TRUNCATED_SCENE_STREAM" },
    { malformedText: malformed, finishReason: "length" },
  );
  expect(event).toMatchObject({
    finishReason: "length",
    malformedRecord: {
      length: malformed.length,
      structure: '{"type":?,"position":[?,?,?,?],?:?',
    },
    fields: [],
  });
});
