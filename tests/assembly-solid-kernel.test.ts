import { beforeAll, describe, expect, it } from "vitest";
import Module from "manifold-3d";
import {
  measureAssemblySolidPair,
  type AssemblySolidInput,
} from "../src/lib/assembly-solid-kernel";

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

let wasm: Awaited<ReturnType<typeof Module>>;

function baked(
  manifold: InstanceType<typeof wasm.Manifold>,
  matrix: readonly number[] = IDENTITY,
): AssemblySolidInput {
  const mesh = manifold.getMesh();
  const vertexCount = mesh.vertProperties.length / mesh.numProp;
  const positions = new Float32Array(vertexCount * 3);
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    positions[vertex * 3] = mesh.vertProperties[vertex * mesh.numProp];
    positions[vertex * 3 + 1] = mesh.vertProperties[vertex * mesh.numProp + 1];
    positions[vertex * 3 + 2] = mesh.vertProperties[vertex * mesh.numProp + 2];
  }
  return {
    positions,
    indices: new Uint32Array(mesh.triVerts),
    matrix,
  };
}

function cubeInput(
  size: readonly [number, number, number],
  position: readonly [number, number, number] = [0, 0, 0],
  matrix?: readonly number[],
) {
  const cube = wasm.Manifold.cube(size, true);
  try {
    const transform = matrix ?? [
      1,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
      0,
      position[0],
      position[1],
      position[2],
      1,
    ];
    return baked(cube, transform);
  } finally {
    cube.delete();
  }
}

describe("assembly solid kernel", () => {
  beforeAll(async () => {
    wasm = await Module();
    wasm.setup();
  });

  it("measures a pin resting inside a hollow sleeve from baked triangle geometry", () => {
    const outer = wasm.Manifold.cube([2, 2, 1], true);
    const bore = wasm.Manifold.cube([1, 1, 2], true);
    const sleeve = outer.subtract(bore);
    const pin = wasm.Manifold.cube([0.8, 0.8, 0.8], true);
    try {
      const result = measureAssemblySolidPair(
        wasm,
        baked(sleeve),
        baked(pin, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.05, 0, 0, 1]),
      );

      // The solids' bounds overlap, but the pin sits wholly inside the sleeve bore.
      expect(result.status).toBe("separated");
      if (result.status === "separated")
        expect(result.gapMeters).toBeCloseTo(0.05, 5);
    } finally {
      pin.delete();
      sleeve.delete();
      bore.delete();
      outer.delete();
    }
  });

  it("accepts a closed boundary around an enclosed void", () => {
    const outer = wasm.Manifold.cube([2, 2, 2], true);
    const cavity = wasm.Manifold.cube([1, 1, 1], true);
    const shell = outer.subtract(cavity);
    const insert = wasm.Manifold.cube([0.5, 0.5, 0.5], true);
    try {
      expect(
        measureAssemblySolidPair(wasm, baked(shell), baked(insert)),
      ).toMatchObject({ status: "separated", gapMeters: 0.25 });
    } finally {
      insert.delete();
      shell.delete();
      cavity.delete();
      outer.delete();
    }
  });

  it("reports positive-volume penetration and exact face contact distinctly", () => {
    const left = cubeInput([1, 1, 1]);
    const overlap = cubeInput([1, 1, 1], [0.75, 0, 0]);
    const contact = cubeInput([1, 1, 1], [1, 0, 0]);

    const penetrating = measureAssemblySolidPair(wasm, left, overlap);
    expect(penetrating.status).toBe("penetrating");
    if (penetrating.status === "penetrating")
      expect(penetrating.overlapVolumeCubicMeters).toBeCloseTo(0.25, 6);

    const touching = measureAssemblySolidPair(wasm, left, contact);
    expect(touching.status).toBe("touching");
    if (touching.status === "touching") expect(touching.gapMeters).toBe(0);
  });

  it("rejects an open triangle shell as inconclusive", () => {
    const closed = cubeInput([1, 1, 1]);
    const open: AssemblySolidInput = {
      ...closed,
      indices: closed.indices!.slice(0, -3),
    };
    expect(measureAssemblySolidPair(wasm, open, closed)).toEqual({
      status: "inconclusive",
      reason: "unsupported-solid",
    });
  });

  it("corrects reflected affine winding before measuring contact", () => {
    const left = cubeInput([1, 1, 1]);
    const reflected = cubeInput(
      [1, 1, 1],
      [0, 0, 0],
      [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1],
    );
    expect(measureAssemblySolidPair(wasm, left, reflected)).toMatchObject({
      status: "touching",
      gapMeters: 0,
    });
  });

  it("returns an explicit censored minimum for gaps beyond the one-meter search", () => {
    const left = cubeInput([1, 1, 1]);
    const distant = cubeInput([1, 1, 1], [2.1, 0, 0]);
    expect(measureAssemblySolidPair(wasm, left, distant)).toEqual({
      status: "beyond-range",
      minimumGapMeters: 1,
    });
  });
});
