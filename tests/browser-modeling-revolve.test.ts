import Module from "manifold-3d";
import { describe, expect, it } from "vitest";
import { parseBrowserModelRecipe } from "../src/lib/browser-modeling";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";

const profile: [number, number][] = [
  [1, 2],
  [3, 2],
  [3, 5],
  [1, 5],
];
const revolve = { id: "profile", kind: "revolve", profile, segments: 32 };
const fullRecipe = {
  version: 1,
  revision: 0,
  output: "profile",
  nodes: [revolve],
};

describe("browser modeling revolve sectors with Manifold", () => {
  it.each([1, 90])(
    "builds a closed, painted %s-degree sector",
    async (sweepDegrees) => {
      const wasm = await Module();
      wasm.setup();
      const result = evaluateManifoldBrowserModelRecipe(
        parseBrowserModelRecipe({
          ...fullRecipe,
          output: "finish",
          nodes: [
            { ...revolve, sweepDegrees },
            {
              id: "finish",
              kind: "material",
              input: "profile",
              color: "#c08040",
            },
          ],
        }),
        wasm,
      );

      const angle = (sweepDegrees * Math.PI) / 180;
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      expect(result.bounds.min[0]).toBeCloseTo(cosine, 9);
      expect(result.bounds.min[1]).toBe(2);
      expect(result.bounds.min[2]).toBeCloseTo(-3 * sine, 9);
      expect(result.bounds.max).toEqual([3, 5, 0]);
      expect(result.statistics).toEqual({
        vertices: 132,
        triangles: 260,
        bytes: 4704,
      });

      const capTriangles = [0, 0];
      const directedEdges = new Set<string>();
      let signedVolume = 0;
      const { vertices, indices } = result;
      for (let index = 0; index < indices.length; index += 3) {
        const a = indices[index];
        const b = indices[index + 1];
        const c = indices[index + 2];
        directedEdges.add(`${a}:${b}`).add(`${b}:${c}`).add(`${c}:${a}`);

        const points = [a, b, c].map((vertex) =>
          vertices.subarray(vertex * 3, vertex * 3 + 3),
        );
        if (points.every(([, , z]) => z === 0)) capTriangles[0] += 1;
        if (points.every(([x, , z]) => Math.abs(x * sine + z * cosine) < 1e-7))
          capTriangles[1] += 1;

        const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = points;
        signedVolume +=
          (ax * (by * cz - bz * cy) +
            ay * (bz * cx - bx * cz) +
            az * (bx * cy - by * cx)) /
          6;
      }
      expect(capTriangles).toEqual([2, 2]);
      expect(directedEdges.size).toBe(indices.length);
      for (const edge of directedEdges) {
        const [from, to] = edge.split(":");
        expect(directedEdges.has(`${to}:${from}`)).toBe(true);
      }
      // Each faceted annular wedge has area (outer² - inner²) / 2 * sin(step).
      const expectedVolume =
        12 * revolve.segments * Math.sin(angle / revolve.segments);
      expect(signedVolume).toBeCloseTo(expectedVolume, 5);
      expect(result.materialSpans).toEqual([
        {
          startIndex: 0,
          indexCount: indices.length,
          material: {
            id: "finish",
            color: "#c08040",
            roughness: 0.76,
            metalness: 0.02,
          },
        },
      ]);
    },
  );

  it("keeps legacy full-revolve buffers and verifies native clamping at 360 degrees", async () => {
    const wasm = await Module();
    wasm.setup();
    const omitted = evaluateManifoldBrowserModelRecipe(
      parseBrowserModelRecipe(fullRecipe),
      wasm,
    );
    const explicit = evaluateManifoldBrowserModelRecipe(
      parseBrowserModelRecipe({
        ...fullRecipe,
        nodes: [{ ...revolve, sweepDegrees: 360 }],
      }),
      wasm,
    );
    expect(explicit).toEqual(omitted);
    expect(omitted.bounds).toEqual({ min: [-3, 2, -3], max: [3, 5, 3] });
    expect(omitted.statistics).toEqual({
      vertices: 128,
      triangles: 256,
      bytes: 4608,
    });

    for (const degrees of [360, 450]) {
      const raw = wasm.Manifold.revolve(profile, revolve.segments, degrees);
      const rotated = raw.rotate([-90, 0, 0]);
      try {
        const mesh = rotated.getMesh();
        expect(new Uint8Array(mesh.vertProperties.buffer)).toEqual(
          new Uint8Array(omitted.vertices.buffer),
        );
        expect(new Uint8Array(mesh.triVerts.buffer)).toEqual(
          new Uint8Array(omitted.indices.buffer),
        );
      } finally {
        rotated.delete();
        raw.delete();
      }
    }
  });

  it("rejects a positive sweep that collapses to zero volume in Manifold", async () => {
    const wasm = await Module();
    wasm.setup();
    const recipe = parseBrowserModelRecipe({
      ...fullRecipe,
      nodes: [{ ...revolve, sweepDegrees: Number.MIN_VALUE }],
    });
    expect(() => evaluateManifoldBrowserModelRecipe(recipe, wasm)).toThrow(
      /profile must produce a nonempty positively oriented solid/,
    );
  });
});
