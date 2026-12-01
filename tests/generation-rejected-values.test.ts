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
      schemaVersion: 1,
      event: "generation-rejected-values",
      requestId,
      commandType: "build_grid_layout",
      operation: 5,
      fields: [
        { path: ["rows", 0], value: " .😀 " },
        { path: ["tiles", 0, "key"], value: "." },
        { path: ["tiles", 1, "key"], value: " " },
        { path: ["tiles", 2, "key"], value: "😀" },
      ],
    });
  });

  it("caps fields and summarizes containers without reading getters or inherited properties", () => {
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
      { path: ["geometry", "shape"], received: "array" },
      { path: ["position", 0], value: null },
      { path: ["position", 1], value: 9 },
    ]);
  });

  it("redacts credential signatures and authentication URLs before truncating", () => {
    const input = {
      assetId: "sk-example-secret",
      groupId: "https://example.test/?access_token=secret",
      stage: "x".repeat(127) + "😀tail",
      geometry: { kind: "x".repeat(150) + " Authorization: Bearer key" },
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
      { path: ["stage"], value: "x".repeat(127), truncated: true },
      { path: ["geometry", "kind"], value: "[redacted]" },
    ]);
  });

  it("ignores sensitive and unchecked paths and requires a valid request ID", () => {
    const rejection = failure(
      "build_grid_layout",
      ["message"],
      ["messages", 0, "type"],
      ["source", "kind"],
      ["job", "shape"],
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
      generationRejectedValuesEvent(requestId, {}, rejection),
    ).toBeUndefined();
    expect(
      generationRejectedValuesEvent(
        "invalid",
        { stage: "bad" },
        failure("set_geometry", ["stage"]),
      ),
    ).toBeUndefined();
  });
});
