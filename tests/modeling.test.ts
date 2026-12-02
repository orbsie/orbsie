import { expect, it } from "vitest";
import { modelingJobSchema } from "../src/lib/modeling";
const mesh = {
  id: "mesh",
  shape: "mesh",
  color: "#338855",
  vertices: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ],
  faces: [[0, 1, 2]],
};
it("accepts novel mesh data and profile modeling with bounded defaults", () => {
  const job = modelingJobSchema.parse({
    version: 1,
    parts: [
      mesh,
      {
        id: "vase",
        shape: "lathe",
        color: "#ffaa77",
        profile: [
          [0.2, 0],
          [0.5, 1],
          [0.3, 2],
        ],
      },
    ],
  });
  expect(job.parts[0].scale).toEqual([1, 1, 1]);
  expect(job.parts[0].roughness).toBeUndefined();
  expect(job.parts[0].metalness).toBeUndefined();
  expect(job.parts[0]).not.toHaveProperty("keyframes");
  expect(job.parts[1].segments).toBe(16);
  expect(job.parts[1]).not.toHaveProperty("sweepDegrees");
});

it("accepts sparse transform keys in author order without replacing base transforms", () => {
  const part = {
    ...mesh,
    position: [5, 0, -2],
    keyframes: [
      { frame: 1, position: [0, 2, 0], scale: [1, 0.001, 20] },
      { frame: 13, rotation: [0, 2 * Math.PI, 0] },
      { frame: 601, position: [0, 50, -100] },
    ],
  };
  expect(
    modelingJobSchema.parse({ version: 1, parts: [part] }).parts[0],
  ).toMatchObject({
    position: part.position,
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    keyframes: part.keyframes,
  });
});

it("rejects invalid transform keys, ordering, and excess keys per part", () => {
  const key = { frame: 1, position: [0, 1, 2] };
  for (const keyframes of [
    [],
    [key, key],
    [{ ...key, frame: 2 }, key],
    [{ frame: 1 }],
    [{ ...key, frame: 0 }],
    [{ ...key, frame: 1.5 }],
    [{ ...key, frame: 602 }],
    [{ ...key, frame: "1" }],
    [{ ...key, position: [0, 0, Infinity] }],
    [{ ...key, rotation: [0, 0, 101] }],
    [{ ...key, scale: [0, 1, 1] }],
    [{ ...key, python: "print('run')" }],
    Array.from({ length: 65 }, (_, i) => ({ ...key, frame: i + 1 })),
  ]) {
    expect(
      modelingJobSchema.safeParse({
        version: 1,
        parts: [{ ...mesh, keyframes }],
      }).success,
    ).toBe(false);
  }
});

it("enforces the shared budget of 256 authored keys across parts", () => {
  const parts = Array.from({ length: 4 }, (_, i) => ({
    ...mesh,
    id: `part-${i}`,
    keyframes: Array.from({ length: 64 }, (_, j) => ({
      frame: j + 1,
      position: [j, 0, 0],
    })),
  }));
  expect(modelingJobSchema.safeParse({ version: 1, parts }).success).toBe(true);
  const result = modelingJobSchema.safeParse({
    version: 1,
    parts: [
      ...parts,
      { ...mesh, keyframes: [{ frame: 1, position: [0, 0, 0] }] },
    ],
  });
  expect(result.error?.issues).toEqual([
    expect.objectContaining({
      message: expect.stringContaining("256-keyframe budget"),
    }),
  ]);
});
it.each(["roughness", "metalness"])(
  "accepts optional %s only as a finite number from 0 to 1",
  (field) => {
    for (const value of [0, 0.25, 1]) {
      const job = modelingJobSchema.parse({
        version: 1,
        parts: [{ ...mesh, [field]: value }],
      });
      expect(job.parts[0]).toHaveProperty(field, value);
    }
    for (const value of [-0.01, 1.01, NaN, Infinity, "0.5", null])
      expect(
        modelingJobSchema.safeParse({
          version: 1,
          parts: [{ ...mesh, [field]: value }],
        }).success,
      ).toBe(false);
  },
);
it("rejects code and arbitrary file references at the modeling boundary", () => {
  for (const addition of [
    { python: "print('run')" },
    { filepath: "/etc/passwd" },
    { url: "https://example.com/model.glb" },
  ])
    expect(
      modelingJobSchema.safeParse({
        version: 1,
        parts: [{ ...mesh, ...addition }],
      }).success,
    ).toBe(false);
});
it("rejects invalid topology, duplicate identity and unbounded modifiers", () => {
  for (const parts of [
    [{ ...mesh, faces: [[0, 1, 9]] }],
    [{ ...mesh, faces: [[0, 0, 1]] }],
    [mesh, mesh],
    [{ ...mesh, subdivision: 3 }],
    [{ ...mesh, scale: [0, 1, 1] }],
  ])
    expect(modelingJobSchema.safeParse({ version: 1, parts }).success).toBe(
      false,
    );
});
it("requires valid profile construction input", () => {
  for (const part of [
    { id: "p", shape: "extrude", color: "#ffffff" },
    {
      id: "p",
      shape: "lathe",
      color: "#ffffff",
      profile: [
        [-1, 0],
        [1, 1],
        [0, 2],
      ],
    },
  ])
    expect(
      modelingJobSchema.safeParse({ version: 1, parts: [part] }).success,
    ).toBe(false);
});
it("rejects jobs over the estimated construction budget", () => {
  const result = modelingJobSchema.safeParse({
    version: 1,
    parts: [
      {
        id: "dense-torus",
        shape: "torus",
        color: "#ffffff",
        segments: 64,
        subdivision: 2,
      },
    ],
  });
  expect(result.success).toBe(false);
  if (!result.success)
    expect(
      result.error.issues.some((issue) =>
        issue.message.includes("estimated construction budget"),
      ),
    ).toBe(true);
});
it("rejects lathe depth because its profile supplies height", () => {
  expect(
    modelingJobSchema.safeParse({
      version: 1,
      parts: [
        {
          id: "lathe",
          shape: "lathe",
          color: "#ffffff",
          profile: [
            [0, 0],
            [0.5, 1],
            [0.25, 2],
          ],
          depth: 1,
        },
      ],
    }).success,
  ).toBe(false);
});

const partialRevolve = {
  id: "sector",
  shape: "revolve",
  color: "#c08040",
  sweepDegrees: 90,
  profile: [
    [1, 2],
    [3, 2],
    [3, 5],
    [1, 5],
  ],
};

function regularProfile(pointCount: number) {
  return Array.from({ length: pointCount }, (_, index) => {
    const angle = (2 * Math.PI * index) / pointCount;
    return [2 + Math.cos(angle), Math.sin(angle)];
  });
}

it("accepts a bounded partial revolve with either polygon winding", () => {
  for (const profile of [
    partialRevolve.profile,
    partialRevolve.profile.toReversed(),
  ]) {
    const job = modelingJobSchema.parse({
      version: 1,
      parts: [{ ...partialRevolve, profile }],
    });
    expect(job.parts[0]).toMatchObject({
      profile,
      segments: 16,
      sweepDegrees: 90,
    });
  }
});

it("requires a partial sweep on a simple nonnegative radial polygon", () => {
  for (const changes of [
    ...[undefined, -1, 0, 360, 361, Infinity, "90"].map((sweepDegrees) => ({
      sweepDegrees,
    })),
    { profile: undefined },
    {
      profile: [
        [-1, 0],
        [2, 0],
        [1, 2],
      ],
    },
    {
      profile: [
        [1, 0],
        [2, 0],
        [3, 0],
      ],
    },
    {
      profile: [
        [1, 0],
        [3, 2],
        [1, 2],
        [2, 0],
      ],
    },
    { profile: [...partialRevolve.profile, partialRevolve.profile[0]] },
    {
      profile: [
        [1, 0],
        [101, 0],
        [2, 1],
      ],
    },
    { profile: regularProfile(129) },
    { segments: 2 },
    { segments: 65 },
    { depth: 1 },
    { shape: "lathe" },
    { shape: "extrude", depth: 1 },
    { shape: "box", profile: undefined },
  ]) {
    expect(
      modelingJobSchema.safeParse({
        version: 1,
        parts: [{ ...partialRevolve, ...changes }],
      }).success,
    ).toBe(false);
  }
});

it("counts partial revolve side walls and caps against the construction budget", () => {
  const dense = {
    ...partialRevolve,
    profile: regularProfile(18),
    segments: 57,
    subdivision: 2,
  };
  const result = modelingJobSchema.safeParse({
    version: 1,
    parts: Array.from({ length: 3 }, (_, index) => ({
      ...dense,
      id: `sector-${index}`,
    })),
  });
  expect(result.error?.issues).toEqual([
    expect.objectContaining({
      message: expect.stringContaining("estimated construction budget"),
    }),
  ]);
});

it("accepts 2 to 12 loft sections of compatible closed profiles only", () => {
  const profile = regularProfile(6);
  const start = { position: [0, 0, 0], profile };
  const end = { position: [0, 0, 4], rotation: [0.1, 0.3, 0.2], profile };
  const part = {
    id: "loft",
    shape: "loft",
    color: "#ffffff",
    sections: [start, end],
  };
  expect(
    modelingJobSchema.parse({ version: 1, parts: [part] }).parts[0],
  ).toMatchObject(part);
  for (const changes of [
    { shape: "box" },
    { sections: undefined },
    { sections: [start] },
    { sections: Array(13).fill(start) },
    { sections: [start, { ...end, profile: profile.toReversed() }] },
    { sections: [start, { ...end, profile: profile.slice(1) }] },
    {
      sections: [
        start,
        { ...end, profile: [...profile.slice(0, -1), profile[0]] },
      ],
    },
    { sections: [start, { ...end, rotation: [0, 0, Infinity] }] },
    { sections: [start, { ...end, path: "/etc/passwd" }] },
    { sections: [start, { ...end, python: "print('run')" }] },
    {
      sections: [start, end].map((section) => ({
        ...section,
        profile: regularProfile(25),
      })),
    },
    { faces: [[0, 1, 2]] },
  ]) {
    expect(
      modelingJobSchema.safeParse({
        version: 1,
        parts: [{ ...part, ...changes }],
      }).success,
    ).toBe(false);
  }
});
