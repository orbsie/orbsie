import { describe, expect, it } from "vitest";
import { inspectObjectMesh } from "../src/lib/object-mesh-inspection";

describe("object mesh inspection", () => {
  it("welds duplicated seam positions and keeps separated pieces distinct", () => {
    const vertices = [
      [0, 0, 0],
      [2, 0, 0],
      [0, 2, 0],
      [2, 0, 0],
      [2, 2, 0],
      [0, 2, 0],
      [2.01, 0, 0],
      [3, 0, 0],
      [3, 1, 0],
    ];
    const positions = new Float32Array(vertices.flat());
    const result = inspectObjectMesh(positions);
    expect(result).toMatchObject({
      dimensionsMeters: [3, 2, 0],
      triangleCount: 3,
      connectedComponents: 2,
    });
    expect(
      inspectObjectMesh(
        new Float32Array([...vertices.flat(), 100, 200, 300]),
        new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]),
      ),
    ).toEqual(result);
  });

  it("retains the opening of a frame in front view", () => {
    const positions = new Float32Array([
      -4, -4, 0, 4, -4, 0, 4, 4, 0, -4, 4, 0, -2, -2, 0, 2, -2, 0, 2, 2, 0, -2,
      2, 0,
    ]);
    const frame = inspectObjectMesh(
      positions,
      new Uint32Array([
        0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
      ]),
    );
    const filled = inspectObjectMesh(
      positions,
      new Uint32Array([0, 1, 2, 0, 2, 3]),
    );
    expect(frame?.silhouette).toEqual({
      front: "ffffc3c3c3c3ffff",
      right: "0000000000000000",
      top: "0000000000000000",
    });
    expect(filled?.silhouette.front).toBe("ffffffffffffffff");
  });

  it("resolves a narrow opening and adds a separate three-quarter silhouette", () => {
    const positions = new Float32Array([
      -4, -4, 0, 4, -4, 0, 4, 4, 0, -4, 4, 0, -0.4, -0.4, 0, 0.4, -0.4, 0, 0.4,
      0.4, 0, -0.4, 0.4, 0,
    ]);
    const indices = new Uint32Array([
      0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
    ]);
    expect(inspectObjectMesh(positions, indices)?.silhouette.front).toBe(
      "ffffffffffffffff",
    );
    const detailed = inspectObjectMesh(positions, indices, true)!.silhouette;
    expect(Object.keys(detailed)).toEqual([
      "front",
      "right",
      "top",
      "threeQuarter",
    ]);
    for (const view of Object.values(detailed)) {
      expect(view).toMatch(/^(?:[.#]{16}\n){15}[.#]{16}$/);
    }
    expect(detailed.front.split("\n").slice(6, 10)).toEqual([
      "################",
      "#######..#######",
      "#######..#######",
      "################",
    ]);
    expect(detailed.threeQuarter).toMatch(/#.*#/);
    expect(detailed.threeQuarter).not.toBe(detailed.front);
  });

  it("preserves aspect ratio and uses the scene-review camera directions", () => {
    const strip = new Float32Array([0, 0, 0, 4, 0, 0, 0, 1, 0, 4, 1, 0]);
    const indices = new Uint32Array([0, 1, 2, 2, 1, 3]);
    expect(inspectObjectMesh(strip, indices)?.silhouette.front).toBe(
      "000000ffff000000",
    );

    const frontTriangle = new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]);
    const rightTriangle = new Float32Array([0, 0, 0, 0, 0, -2, 0, 2, 0]);
    const topTriangle = new Float32Array([0, 0, 0, 2, 0, 0, 0, 0, -2]);
    const expected = "80c0e0f0f8fcfeff";
    expect(inspectObjectMesh(frontTriangle)?.silhouette.front).toBe(expected);
    expect(inspectObjectMesh(rightTriangle)?.silhouette.right).toBe(expected);
    expect(inspectObjectMesh(topTriangle)?.silhouette.top).toBe(expected);
  });

  it("handles point-degenerate geometry", () => {
    expect(inspectObjectMesh(new Float32Array(9).fill(3))).toEqual({
      dimensionsMeters: [0, 0, 0],
      triangleCount: 1,
      connectedComponents: 1,
      silhouette: {
        front: "0000000000000000",
        right: "0000000000000000",
        top: "0000000000000000",
      },
    });
  });

  it("rejects empty, malformed, non-finite, and over-budget geometry", () => {
    const positions = new Float32Array(9);
    expect(inspectObjectMesh(new Float32Array())).toBeUndefined();
    expect(inspectObjectMesh(new Float32Array(10))).toBeUndefined();
    expect(inspectObjectMesh(new Float32Array(12))).toBeUndefined();
    expect(inspectObjectMesh(positions, new Uint32Array())).toBeUndefined();
    expect(
      inspectObjectMesh(positions, new Uint32Array([0, 1])),
    ).toBeUndefined();
    expect(
      inspectObjectMesh(positions, new Uint32Array([0, 1, 3])),
    ).toBeUndefined();
    expect(inspectObjectMesh(new Float32Array(9).fill(NaN))).toBeUndefined();
    expect(
      inspectObjectMesh(new Float32Array(75_001 * 3), new Uint32Array(3)),
    ).toBeUndefined();
    expect(
      inspectObjectMesh(positions, new Uint32Array(75_003)),
    ).toBeUndefined();
  });
});
