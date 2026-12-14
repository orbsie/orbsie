import { describe, expect, it } from "vitest";
import {
  decodeStrictSceneCommand,
  strictSceneCommandJSONSchemaForCapabilities,
} from "../src/lib/server/strict-scene-schema";
import {
  blankProject,
  commandSchema,
  parseModelCommandForProcessing,
  projectSchema,
} from "../src/lib/protocol";

function absent() {
  return { present: false };
}

function present(value: unknown) {
  return { present: true, value };
}

function transformWire(overrides: Record<string, unknown> = {}) {
  return {
    type: "set_transform",
    id: "tree",
    position: absent(),
    rotation: absent(),
    scale: absent(),
    assetPolicy: absent(),
    ...overrides,
  };
}

function reserveWire(parentId: unknown = absent()) {
  return {
    type: "reserve_entity",
    entity: {
      id: "tree",
      label: "Tree",
      position: [0, 0, 0],
      scale: [1, 1, 1],
      rotation: absent(),
      parentId,
      color: "#88aa55",
      materialRole: absent(),
      behavior: absent(),
      assetPolicy: absent(),
      stage: "seed",
    },
  };
}

function auditSchema(schema: unknown) {
  const stats = { properties: 0, maxDepth: 0 };
  function visit(value: unknown, depth: number) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, depth));
      return;
    }
    const record = value as Record<string, unknown>;
    const isObject = record.type === "object" || record.properties;
    if (isObject) {
      const properties =
        record.properties && typeof record.properties === "object"
          ? Object.keys(record.properties as object)
          : [];
      const required = Array.isArray(record.required) ? record.required : [];
      expect(record.additionalProperties).toBe(false);
      expect(required).toEqual(properties);
      stats.properties += properties.length;
      stats.maxDepth = Math.max(stats.maxDepth, depth);
    }
    for (const child of Object.values(record))
      visit(child, isObject ? depth + 1 : depth);
  }
  visit(schema, 0);
  return stats;
}

describe("strict scene wire schema", () => {
  it.each([undefined, "Pick up the parcel, scan it, then reach the drop-off."])(
    "decodes a strict game with instructions %j",
    (instructions) => {
      const game = { variables: [], rules: [] };
      expect(
        decodeStrictSceneCommand({
          type: "set_game",
          game: {
            ...game,
            spawn: absent(),
            ...(instructions && { instructions: present(instructions) }),
          },
        }),
      ).toEqual({
        type: "set_game",
        game: { ...game, ...(instructions && { instructions }) },
      });
    },
  );

  it.each([{ clickTargets: undefined }, { clickTargets: ["key"] }])(
    "decodes a strict grid route with click targets $clickTargets",
    ({ clickTargets }) => {
      const checks = [
        { type: "collect-after-input", entityId: "key" },
        { type: "grid-blocker", entityId: "gate", targetId: "exit" },
        { type: "outcome", outcome: "won" },
      ];
      const route = {
        targets: ["key", "exit"],
        ...(clickTargets && { clickTargets }),
      };
      expect(
        decodeStrictSceneCommand(
          {
            type: "commit_revision",
            message: "Route complete",
            playtest: absent(),
            verification: present({
              version: 1,
              cases: [
                {
                  id: "route",
                  gridRoute: {
                    targets: route.targets,
                    ...(clickTargets && {
                      clickTargets: present(clickTargets),
                    }),
                    settleFrames: absent(),
                  },
                  checks: checks.map((check) =>
                    check.type === "grid-blocker"
                      ? { ...check, fromId: absent() }
                      : check,
                  ),
                },
              ],
            }),
          },
          false,
          true,
        ),
      ).toMatchObject({
        verification: { cases: [{ id: "route", gridRoute: route, checks }] },
      });
    },
  );

  it.each([undefined, 210])(
    "decodes a strict revolve replacement with sweep %j",
    (sweepDegrees) => {
      const profile = [
        [0.2, -0.5],
        [0.4, 0.5],
        [0.2, 1],
      ];
      const recipeNode = { id: "revolve", kind: "revolve", segments: 16 };
      const wire = {
        type: "patch_model_recipe",
        id: "shape",
        expectedRevision: 0,
        replacements: [
          {
            ...recipeNode,
            profile: profile.map(([item0, item1]) => ({ item0, item1 })),
            ...(sweepDegrees !== undefined && {
              sweepDegrees: present(sweepDegrees),
            }),
          },
        ],
      };
      expect(decodeStrictSceneCommand(wire, false, true, true)).toEqual({
        ...wire,
        replacements: [
          {
            ...recipeNode,
            profile,
            ...(sweepDegrees !== undefined && { sweepDegrees }),
          },
        ],
      });
    },
  );

  it.each([false, true])(
    "decodes older and current strict surface assignments with slot editing %j",
    (slotEditing) => {
      const surface = { id: "white-oak-grain" };
      const command = {
        type: "set_surface",
        id: "shape",
        ...(slotEditing && { slot: present("front") }),
      };
      const decode = (value: unknown) =>
        decodeStrictSceneCommand(value, false, true, true, slotEditing);
      const canonical = {
        type: "set_surface",
        id: "shape",
        ...(slotEditing && { slot: "front" }),
      };
      expect(
        decode({ ...command, surface: { ...surface, repeatMeters: absent() } }),
      ).toEqual({ ...canonical, surface });
      expect(decode({ ...command, surface: null })).toEqual({
        ...canonical,
        surface: null,
      });
      expect(
        decode({
          ...command,
          surface: {
            ...surface,
            repeatMeters: present(2),
            projection: present("xz"),
          },
        }),
      ).toEqual({
        ...canonical,
        surface: { ...surface, repeatMeters: 2, projection: "xz" },
      });
      expect(() =>
        decode({
          ...command,
          surface: {
            ...surface,
            repeatMeters: absent(),
            projection: present("uv"),
          },
        }),
      ).toThrow();
    },
  );

  it("decodes bounded UV edits and restricts atlas regions to named planes and slots", () => {
    const id = "white-oak-grain";
    const atlas = { u0: 0.25, v0: 0.125, u1: 0.75, v1: 0.375 };
    const uvTransform = { rotationDegrees: 90, scale: [2, 1] };
    const wire = {
      type: "set_surface",
      id: "panel",
      slot: present("trim"),
      surface: {
        id,
        repeatMeters: absent(),
        projection: present("xy"),
        atlas: present(atlas),
        uvTransform: present({
          rotationDegrees: present(90),
          scale: present([2, 1]),
          offset: absent(),
        }),
      },
    };
    const decoded = decodeStrictSceneCommand(wire, false, true, true, true);
    const surface = { id, projection: "xy", atlas, uvTransform };
    const command = { type: "set_surface", id: "panel", slot: "trim", surface };
    expect(commandSchema.parse(decoded)).toEqual(command);
    expect(
      commandSchema.safeParse({ ...command, slot: undefined }).success,
    ).toBe(false);
    for (const invalid of [
      { ...surface, projection: "box" },
      { ...surface, atlas: { ...atlas, u1: 0.251 } },
      { ...surface, atlas: { ...atlas, v1: 1.1 } },
      { ...surface, uvTransform: { scale: [0, 1] } },
      { ...surface, uvTransform: { offset: [0, Infinity] } },
    ])
      expect(
        commandSchema.safeParse({ ...command, surface: invalid }).success,
      ).toBe(false);
  });

  it.each([
    { localModeling: false, recipePatches: false, maxBytes: 160_000 },
    { localModeling: false, recipePatches: true, maxBytes: 195_000 },
    { localModeling: true, recipePatches: true, maxBytes: 201_500 },
  ])(
    "projects bounded closed presence wrappers with local modeling $localModeling and recipe edits $recipePatches",
    ({ localModeling, recipePatches, maxBytes }) => {
      const schema = strictSceneCommandJSONSchemaForCapabilities(
        localModeling,
        true,
        recipePatches,
        recipePatches,
      );
      const encoded = JSON.stringify(schema);
      expect(encoded).not.toContain('"oneOf"');
      expect(encoded).not.toContain('"prefixItems"');
      expect(encoded).not.toContain('"default"');
      expect(encoded).not.toContain('"$schema"');
      expect(encoded).not.toContain('"allOf"');
      // Planet controls, light, prefab, and attachment inputs bring the measured
      // baselines to 146,709 / 182,085 / 188,316 bytes. The dedicated catalog
      // part operation adds 1,808 bytes without repeating its edits in set_geometry.
      // Prefab variants and independent motion checks bring the measured sizes
      // to 157,976 / 193,352 / 199,583 bytes.
      expect(Buffer.byteLength(encoded)).toBeLessThan(maxBytes);
      expect(encoded.length).toBeGreaterThan(23_992);

      const stats = auditSchema(schema);
      expect(stats.properties).toBeLessThan(5_000);
      expect(stats.maxDepth).toBeLessThanOrEqual(10);
    },
  );

  it("decodes an atomic recipe patch with scalar parameters and topology changes", () => {
    const originalPart = { id: "pedestal", kind: "box", size: [1, 2, 3] };
    const stem = { id: "stem", kind: "box", size: [0.4, 1.2, 0.4] };
    const project = projectSchema.parse({
      ...blankProject(),
      entities: [
        {
          id: "fixture",
          label: "Fixture",
          stage: "ready",
          position: [0, 0, 0],
          color: "#aa6644",
          geometry: {
            kind: "generated",
            detail: "refined",
            job: {
              backend: "browser-manifold",
              recipe: {
                version: 1,
                revision: 7,
                output: "model",
                nodes: [
                  originalPart,
                  stem,
                  { id: "old-rim", kind: "sphere", radius: 0.15 },
                  {
                    id: "model",
                    kind: "compose",
                    inputs: ["pedestal", "stem", "old-rim"],
                  },
                ],
              },
            },
          },
        },
      ],
    });
    const replacement = {
      id: "model",
      kind: "compose",
      inputs: ["pedestal", "stem", "new-rim"],
    };
    const profile = [
      [0.2, 0],
      [0.4, 0],
      [0.4, 1],
      [0.2, 1],
    ];
    const rim = { id: "new-rim", kind: "revolve", profile, segments: 16 };
    const finish = {
      id: "finished",
      kind: "material",
      input: "model",
      color: "#556677",
      roughness: 0.4,
      metalness: 0.6,
    };
    const parameters = [{ id: "pedestal", path: "size.0", value: 2 }];
    const target = {
      type: "patch_model_recipe",
      id: "fixture",
      expectedRevision: 7,
    };
    const command = decodeStrictSceneCommand(
      {
        ...target,
        replacements: present([replacement]),
        parameters: present(parameters),
        additions: present([
          {
            ...rim,
            profile: profile.map(([item0, item1]) => ({ item0, item1 })),
          },
          finish,
        ]),
        removals: present(["old-rim"]),
        output: present("finished"),
      },
      false,
      true,
      true,
    );
    expect(command).toEqual({
      ...target,
      replacements: [replacement],
      parameters,
      additions: [rim, finish],
      removals: ["old-rim"],
      output: "finished",
    });
    expect(
      parseModelCommandForProcessing(command, false, true, project),
    ).toMatchObject({
      type: "set_geometry",
      id: "fixture",
      geometry: {
        job: {
          recipe: {
            revision: 8,
            output: "finished",
            nodes: [
              { ...originalPart, size: [2, 2, 3] },
              stem,
              replacement,
              rim,
              finish,
            ],
          },
        },
      },
    });
    const overBudget = decodeStrictSceneCommand(
      {
        ...target,
        parameters: present(Array(8).fill(parameters[0])),
        output: present("model"),
      },
      false,
      true,
      true,
    );
    expect(() =>
      parseModelCommandForProcessing(overBudget, false, true, project),
    ).toThrow(/between 1 and 8 edits/);
  });

  it("keeps strict recipe parameters and optional wrappers bounded", () => {
    const patch = {
      type: "patch_model_recipe",
      id: "fixture",
      expectedRevision: 7,
    };
    const decode = (actions: Record<string, unknown>) =>
      decodeStrictSceneCommand({ ...patch, ...actions }, false, true, true);
    const scalar = { id: "rim", path: "radius", value: 0.75 };
    const parameters = [
      scalar,
      { id: "rim", path: "axis", value: "y" },
      { id: "path", path: "closed", value: true },
    ];
    expect(
      decode({ parameters: present(parameters), additions: absent() }),
    ).toEqual({ ...patch, parameters });
    for (const actions of [
      { parameters: [scalar] },
      { parameters: present([]) },
      { parameters: present(Array(9).fill(scalar)) },
      { parameters: present([{ ...scalar, path: "radius[0]" }]) },
      { parameters: present([{ ...scalar, value: null }]) },
      { parameters: present([{ ...scalar, value: Infinity }]) },
      { additions: { present: false, value: [] } },
      { removals: present(["invalid/id"]) },
      { output: { present: true } },
    ])
      expect(() => decode(actions)).toThrow();
    expect(() =>
      decodeStrictSceneCommand(
        { ...patch, parameters: present([scalar]) },
        false,
        true,
        false,
      ),
    ).toThrow();
  });

  it("decodes a scoped art direction patch with explicit clears", () => {
    const patch = {
      palette: { primary: "#c56242", neutral: null },
      camera: null,
    };
    expect(
      decodeStrictSceneCommand({
        type: "set_environment",
        sky: absent(),
        ground: absent(),
        water: absent(),
        artDirection: present({
          palette: present({
            primary: present(patch.palette.primary),
            secondary: absent(),
            accent: absent(),
            neutral: present(null),
            hazard: absent(),
            goal: absent(),
          }),
          lighting: absent(),
          camera: present(null),
          feedback: absent(),
        }),
      }),
    ).toEqual({ type: "set_environment", artDirection: patch });
  });

  it("strictly decodes omitted, absent, and supplied mirror origins", () => {
    const source = { id: "part", kind: "box", size: [1, 2, 3] };
    const mirror = {
      id: "copy",
      kind: "mirror",
      input: source.id,
      normal: [2, 2, 2],
    };
    const command = (node: Record<string, unknown>) => ({
      type: "set_geometry",
      id: "shape",
      geometry: {
        kind: "generated",
        collision: "none",
        detail: "refined",
        job: {
          backend: "browser-manifold",
          recipe: {
            version: 1,
            revision: 0,
            output: mirror.id,
            nodes: [source, node],
          },
        },
        tint: absent(),
      },
      assetPolicy: absent(),
    });
    const patch = (node: Record<string, unknown>) => ({
      type: "patch_model_recipe",
      id: "shape",
      expectedRevision: 0,
      replacements: [node],
    });
    const origin = [2, 3, 1];
    for (const [wire, canonical] of [
      [mirror, mirror],
      [{ ...mirror, origin: absent() }, mirror],
      [
        { ...mirror, origin: present(origin) },
        { ...mirror, origin },
      ],
    ]) {
      const decoded = decodeStrictSceneCommand(command(wire), false, true);
      const {
        geometry: { tint: _tint, ...geometry },
        assetPolicy: _assetPolicy,
        ...canonicalCommand
      } = command(canonical);
      expect(decoded).toEqual({ ...canonicalCommand, geometry });
      expect(parseModelCommandForProcessing(decoded, false, true)).toEqual(
        decoded,
      );
      expect(decodeStrictSceneCommand(patch(wire), false, true, true)).toEqual(
        patch(canonical),
      );
    }
    for (const invalid of [
      origin,
      present(null),
      present([1, 2]),
      present([1, 2, 101]),
    ]) {
      expect(() =>
        decodeStrictSceneCommand(
          command({ ...mirror, origin: invalid }),
          false,
          true,
        ),
      ).toThrow();
      expect(() =>
        decodeStrictSceneCommand(
          patch({ ...mirror, origin: invalid }),
          false,
          true,
          true,
        ),
      ).toThrow();
    }
  });

  it("round-trips omitted and supplied transforms without changing omission semantics", () => {
    const omitted = decodeStrictSceneCommand(transformWire(), false, true);
    expect(omitted).toEqual({ type: "set_transform", id: "tree" });
    expect(parseModelCommandForProcessing(omitted, false, true)).toEqual(
      omitted,
    );

    const supplied = decodeStrictSceneCommand(
      transformWire({ position: present([1, 2, 3]) }),
      false,
      true,
    );
    expect(supplied).toEqual({
      type: "set_transform",
      id: "tree",
      position: [1, 2, 3],
    });
  });

  it("round-trips a required set_label command and rejects extra wire fields", () => {
    const command = { type: "set_label", id: "tree", label: "Mushroom" };
    const schema = strictSceneCommandJSONSchemaForCapabilities(false, true);
    expect(JSON.stringify(schema)).toContain('"set_label"');
    expect(decodeStrictSceneCommand(command, false, true)).toEqual(command);
    expect(parseModelCommandForProcessing(command, false, true)).toEqual(
      command,
    );
    expect(() =>
      decodeStrictSceneCommand(
        { ...command, assetPolicy: { present: false } },
        false,
        true,
      ),
    ).toThrow();
  });

  it("preserves omitted versus explicit null for nullable parentId", () => {
    const omitted = decodeStrictSceneCommand(reserveWire(), false, true);
    expect(omitted).toMatchObject({ type: "reserve_entity" });
    expect(omitted).not.toHaveProperty("entity.parentId");

    const explicitNull = decodeStrictSceneCommand(
      reserveWire(present(null)),
      false,
      true,
    );
    expect(explicitNull).toHaveProperty("entity.parentId", null);
    expect(parseModelCommandForProcessing(explicitNull, false, true)).toEqual(
      explicitNull,
    );
  });

  it("round-trips verified attachment placement and clearing", () => {
    const attachment = { parentEntityId: "archer", nodeId: "node-6" };
    const wire = reserveWire();
    const reserved = decodeStrictSceneCommand(
      {
        ...wire,
        entity: { ...wire.entity, attachment: present(attachment) },
      },
      false,
      true,
    );
    expect(reserved).toHaveProperty("entity.attachment", attachment);
    const detached = decodeStrictSceneCommand(
      transformWire({ attachment: present(null) }),
      false,
      true,
    );
    expect(detached).toEqual({
      type: "set_transform",
      id: "tree",
      attachment: null,
    });
  });

  it("decodes planet gameplay, clip changes and authored light in one native command", () => {
    const controller = { type: "planet", center: [0, 0, 0], radius: 3 };
    const light = { type: "set_light", entityId: "lantern", intensity: 4 };
    const animation = {
      type: "set_animation",
      entityId: "archer",
      clipId: "clip-1",
    };
    const canonicalRule = {
      id: "switch",
      trigger: { type: "input", action: "jump" },
      conditions: [],
      actions: [light, { ...animation, blendSeconds: 0.2 }],
    };
    const decoded = decodeStrictSceneCommand(
      {
        type: "set_game",
        game: {
          spawn: absent(),
          controller: present(controller),
          variables: [],
          rules: [
            {
              ...canonicalRule,
              actions: [light, { ...animation, blendSeconds: present(0.2) }],
            },
          ],
        },
      },
      false,
      true,
    );
    expect(decoded).toEqual({
      type: "set_game",
      game: { controller, variables: [], rules: [canonicalRule] },
    });
    expect(parseModelCommandForProcessing(decoded, false, true)).toEqual(
      decoded,
    );
  });

  it("decodes a typed lamp prefab and preserves the source-light fields", () => {
    const prefab = {
      version: 1,
      id: "lamp",
      kind: "lamp",
      targetId: "lantern",
      triggerId: "lever",
      light: { color: "#ffdca3", intensity: 4, distance: 8 },
    };
    const decoded = decodeStrictSceneCommand(
      {
        type: "bind_interaction_prefab",
        expectedRevision: null,
        prefab: { ...prefab, initialOn: false },
      },
      false,
      true,
    );
    expect(decoded).toEqual({
      type: "bind_interaction_prefab",
      expectedRevision: null,
      prefab: { ...prefab, initialOn: false },
    });
  });

  it("rejects null for an optional field whose canonical schema is not nullable", () => {
    expect(() =>
      decodeStrictSceneCommand(
        transformWire({ position: present(null) }),
        false,
        true,
      ),
    ).toThrow();
  });

  it("rejects malformed presence wrappers and extra wrapper keys", () => {
    expect(() =>
      decodeStrictSceneCommand(
        transformWire({ position: { present: false, value: [1, 2, 3] } }),
        false,
        true,
      ),
    ).toThrow();
    expect(() =>
      decodeStrictSceneCommand(
        transformWire({ position: { present: true } }),
        false,
        true,
      ),
    ).toThrow();
  });

  it("round-trips nested optional behavior fields", () => {
    const command = {
      type: "set_behavior",
      id: "platform",
      behavior: {
        type: "move",
        speed: absent(),
        amplitude: present(0.25),
        axis: present("x"),
      },
      assetPolicy: absent(),
    };
    const decoded = decodeStrictSceneCommand(command, false, true);
    expect(decoded).toEqual({
      type: "set_behavior",
      id: "platform",
      behavior: { type: "move", amplitude: 0.25, axis: "x" },
    });
  });

  it("round-trips editable spline and section options in a strict scene response", () => {
    const command = {
      type: "set_geometry",
      id: "shape",
      geometry: {
        kind: "generated",
        collision: "none",
        detail: "refined",
        job: {
          backend: "browser-manifold",
          recipe: {
            version: 1,
            revision: 0,
            output: "handle",
            nodes: [
              {
                id: "handle",
                kind: "sweep",
                path: [
                  [0, 0, 0],
                  [0.2, 1, 0],
                ],
                profiles: [
                  [0.1, 0.12],
                  [0.12, 0.08],
                ],
                rollDegrees: present([0, -35]),
                interpolation: present({
                  kind: "catmull-rom",
                  samplesPerSpan: 4,
                }),
                section: present({
                  kind: "rounded-rectangle",
                  cornerFraction: 0.3,
                  segmentsPerCorner: 3,
                }),
                widthDirection: present([1, 0, 0]),
              },
            ],
          },
        },
        tint: absent(),
      },
      assetPolicy: absent(),
    };
    expect(decodeStrictSceneCommand(command, false, true)).toMatchObject({
      geometry: {
        job: {
          recipe: {
            nodes: [
              {
                id: "handle",
                path: [
                  [0, 0, 0],
                  [0.2, 1, 0],
                ],
                profiles: [
                  [0.1, 0.12],
                  [0.12, 0.08],
                ],
                rollDegrees: [0, -35],
                interpolation: { kind: "catmull-rom", samplesPerSpan: 4 },
                section: {
                  kind: "rounded-rectangle",
                  cornerFraction: 0.3,
                  segmentsPerCorner: 3,
                },
                widthDirection: [1, 0, 0],
              },
            ],
          },
        },
      },
    });
  });

  it("uses discriminator-safe unions and restores heterogeneous recipe tuples", () => {
    const command = {
      type: "set_geometry",
      id: "shape",
      geometry: {
        kind: "generated",
        collision: "none",
        detail: "refined",
        job: {
          backend: "browser-manifold",
          recipe: {
            version: 1,
            revision: 0,
            output: "revolve",
            nodes: [
              {
                id: "revolve",
                kind: "revolve",
                profile: [
                  { item0: 0.2, item1: -0.5 },
                  { item0: 0.4, item1: 0.5 },
                  { item0: 0.2, item1: 1 },
                ],
                segments: 16,
              },
            ],
          },
        },
        tint: absent(),
      },
      assetPolicy: absent(),
    };
    const decoded = decodeStrictSceneCommand(command, false, true);
    expect(decoded).toMatchObject({
      type: "set_geometry",
      geometry: {
        kind: "generated",
        job: {
          recipe: {
            nodes: [
              {
                kind: "revolve",
                profile: [
                  [0.2, -0.5],
                  [0.4, 0.5],
                  [0.2, 1],
                ],
              },
            ],
          },
        },
      },
    });
    expect(parseModelCommandForProcessing(decoded, false, true)).toEqual(
      decoded,
    );
  });

  it("rejects an invalid generated-node discriminator before decoding", () => {
    expect(() =>
      decodeStrictSceneCommand(
        {
          type: "set_geometry",
          id: "shape",
          geometry: {
            kind: "generated",
            collision: "none",
            detail: "refined",
            job: {
              backend: "browser-manifold",
              recipe: {
                version: 1,
                revision: 0,
                output: "box",
                nodes: [{ id: "box", kind: "invalid", size: [1, 1, 1] }],
              },
            },
            tint: absent(),
          },
          assetPolicy: absent(),
        },
        false,
        true,
      ),
    ).toThrow();
  });
});
