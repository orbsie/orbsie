import { describe, expect, it } from "vitest";
import {
  AuthoringEditScopeError,
  UnrequestedBehaviorError,
  assertAuthoringEditBase,
  assertAuthoringEditCommand,
  assertAuthoringEditResult,
  deriveAuthoringEditScope,
} from "../src/lib/authoring-edit-scope";
import type { AssetId } from "../src/lib/asset-catalog";
import { deriveAssetPolicy } from "../src/lib/asset-policy";
import { buildProviderMessages } from "../src/lib/server/generation";
import {
  fixtureEdit,
  fixtureEntities,
  fixtureVariantCommands,
  modernFixtureEntities,
} from "../src/lib/fixtures";
import {
  applyOperation,
  blankProject,
  committed,
  projectSchema,
  type Command,
  type Entity,
  type Group,
  type Project,
} from "../src/lib/protocol";

function object(id: string, label: string, parentId?: string): Entity {
  return {
    id,
    label,
    parentId,
    position: [0, 0, 0],
    scale: [1, 1, 1],
    color: "#226644",
    geometry: { kind: "rock", detail: "refined" },
    stage: "ready",
  };
}

function group(id: string, parentId?: string): Group {
  return { id, parentId, label: id, position: [0, 0, 0], scale: [1, 1, 1] };
}

function world() {
  return projectSchema.parse({
    ...blankProject(),
    revision: 9,
    entities: [object("lantern", "Lantern"), object("pedestal", "Stone Stand")],
    game: {
      rules: [
        {
          id: "award",
          trigger: { type: "click", entityId: "pedestal" },
          actions: [{ type: "add_score", amount: 2 }],
        },
      ],
    },
  });
}

const commit = { type: "commit_revision", message: "Edited." } as const;
const recolor = {
  type: "set_material",
  id: "lantern",
  color: "#aa4433",
} as const;

function transaction(
  baseline: Project,
  prompt: string,
  selected: string | null = "lantern",
) {
  const scope = deriveAuthoringEditScope(
    prompt,
    selected ?? undefined,
    baseline,
  );
  let cursor = { runId: "follow-up", sequence: 0, seen: new Set<string>() };
  let draft = baseline;
  function apply(command: Command) {
    assertAuthoringEditCommand(scope, draft, command);
    const result = applyOperation(
      draft,
      {
        version: 1,
        projectId: baseline.id,
        runId: cursor.runId,
        operationId: `op-${cursor.sequence + 1}`,
        sequence: cursor.sequence + 1,
        baseRevision: draft.revision,
        command,
      },
      cursor,
    );
    assertAuthoringEditResult(scope, result.project, {
      final: command.type === "commit_revision",
    });
    draft = result.project;
    cursor = result.cursor;
    return draft;
  }
  return { apply, scope, draft: () => draft };
}

describe("revision-bound selected follow-ups", () => {
  it("rejects unrelated writes before they can mutate the draft", () => {
    const baseline = world();
    const run = transaction(baseline, "Recolor this lantern red");
    run.apply(recolor);
    expect(() => run.apply({ ...recolor, id: "pedestal" })).toThrow(
      AuthoringEditScopeError,
    );
    expect(() => run.apply({ type: "remove_entity", id: "lantern" })).toThrow(
      AuthoringEditScopeError,
    );
    expect(() =>
      run.apply({ type: "set_environment", sky: "#113355" }),
    ).toThrow(/environment/);
    expect(() => run.apply({ type: "set_game", game: null })).toThrow(
      /game rules/,
    );
    expect(run.draft().entities[1]).toEqual(baseline.entities[1]);
    expect(baseline.entities[0].color).toBe("#226644");
    expect(baseline.revision).toBe(9);
  });

  it("allows an explicit score adjustment on an existing selected rule only", () => {
    const baseline = world();
    const existing = baseline.game!.rules[0];
    baseline.game!.rules = [
      existing,
      {
        ...existing,
        id: "selected-award",
        trigger: { type: "click", entityId: "lantern" },
      },
    ];
    const game = {
      ...baseline.game!,
      rules: [
        existing,
        {
          ...baseline.game!.rules[1],
          actions: [{ type: "add_score", amount: 5 } as const],
        },
      ],
    };
    const run = transaction(
      baseline,
      "Change this Lantern to award five points",
    );
    expect(() =>
      run.apply({
        type: "set_game",
        game: { ...game, rules: [...game.rules].reverse() },
      }),
    ).toThrow(/game rules/);
    expect(run.apply({ type: "set_game", game }).game).toEqual(game);
    const material = transaction(
      baseline,
      "Paint this round rock red and leave the rules alone",
    );
    expect(material.scope.intent).toBe("material");
    expect(() => material.apply({ type: "set_game", game })).toThrow(
      /game rules/,
    );
    expect(() =>
      material.apply({
        type: "set_geometry",
        id: "lantern",
        geometry: { kind: "mushroom", detail: "refined" },
      }),
    ).toThrow(/shape or behavior/);
  });

  it("appends only one requested terminal interaction on the selected object", () => {
    const baseline = world();
    const rule = {
      id: "finish-lantern",
      trigger: { type: "click", entityId: "lantern" },
      conditions: [],
      actions: [{ type: "win" }],
    } satisfies NonNullable<Project["game"]>["rules"][number];
    const run = transaction(
      baseline,
      "Make this pink and add a finish trigger",
    );
    const original = baseline.game!;
    function edit(game: NonNullable<Project["game"]>) {
      return run.apply({ type: "set_game", game });
    }
    expect(() => edit({ ...original, rules: [rule] })).toThrow(/game rules/);
    expect(() =>
      edit({
        ...original,
        rules: [...original.rules, { ...rule, trigger: { type: "start" } }],
      }),
    ).toThrow(/game rules/);
    expect(() =>
      edit({
        ...original,
        rules: [
          ...original.rules,
          { ...rule, trigger: { type: "click", entityId: "pedestal" } },
        ],
      }),
    ).toThrow(/game rules/);
    expect(() =>
      edit({
        ...original,
        rules: [...original.rules, rule, { ...rule, id: "other-finish" }],
      }),
    ).toThrow(/game rules/);
    expect(() =>
      edit({
        ...original,
        rules: [...original.rules, { ...rule, actions: [{ type: "lose" }] }],
      }),
    ).toThrow(/game rules/);
    expect(() =>
      edit({
        ...original,
        rules: [...original.rules, rule],
        spawn: [12, 0, 0],
      }),
    ).toThrow(/game rules/);
    expect(() =>
      run.apply({
        type: "reserve_entity",
        entity: object("surprise", "Surprise"),
      }),
    ).toThrow(AuthoringEditScopeError);
    const requested = { ...original, rules: [...original.rules, rule] };
    expect(edit(requested).game).toEqual(requested);
    expect(run.apply(commit).entities).toEqual(baseline.entities);

    const plain = transaction(baseline, "Make this pink");
    expect(() => plain.apply({ type: "set_game", game: requested })).toThrow(
      /game rules/,
    );
    const otherTarget = transaction(
      baseline,
      "Add a finish trigger on the Stone Stand",
    );
    expect(() =>
      otherTarget.apply({ type: "set_game", game: requested }),
    ).toThrow(/game rules/);

    const noGame = { ...baseline, game: undefined };
    const first = transaction(noGame, "Add a loss trigger");
    const loss = { ...rule, actions: [{ type: "lose" } as const] };
    expect(
      first.apply({ type: "set_game", game: { variables: [], rules: [loss] } })
        .game?.rules,
    ).toEqual([loss]);
  });

  it("checks collateral changes again against the original scene", () => {
    const baseline = world();
    const { scope } = transaction(baseline, "Make it wider");
    const patch = { ...baseline, revision: 10 };
    expect(() =>
      assertAuthoringEditResult(scope, {
        ...patch,
        entities: [baseline.entities[0]],
      }),
    ).toThrow(AuthoringEditScopeError);
    expect(() =>
      assertAuthoringEditResult(scope, {
        ...patch,
        environment: { ...patch.environment, sky: "#000000" },
      }),
    ).toThrow(/environment/);
    expect(() =>
      assertAuthoringEditResult(scope, { ...patch, game: undefined }),
    ).toThrow(/game rules/);
  });

  it("permits tinting and surface changes while preserving geometry and rules", () => {
    const baseline = world();
    const run = transaction(
      baseline,
      "Keep this shape and give it a red finish",
    );
    run.apply(recolor);
    expect(run.scope.intent).toBe("material");
    expect(() =>
      run.apply({ type: "set_transform", id: "lantern", scale: [2, 2, 2] }),
    ).toThrow(/shape or behavior/);
    expect(() =>
      run.apply({
        type: "set_geometry",
        id: "lantern",
        geometry: { kind: "tree", detail: "refined" },
      }),
    ).toThrow(/shape or behavior/);
    const equivalentGame = Object.fromEntries(
      Object.entries(baseline.game!).reverse(),
    ) as Project["game"];
    run.apply({ type: "set_game", game: equivalentGame! });
    const result = run.apply(commit);
    expect(result.entities[0].geometry).toEqual({
      ...baseline.entities[0].geometry,
      tint: recolor.color,
    });
    expect(result.entities[1]).toEqual(baseline.entities[1]);
    expect(result.game).toEqual(baseline.game);
    expect(result.environment).toEqual(baseline.environment);
  });

  it("allows a custom part repaint but detects a disguised dimension change", () => {
    const baseline = world();
    const part = {
      shape: "box" as const,
      position: [0, 0, 0] as [number, number, number],
      scale: [1, 1, 1] as [number, number, number],
      color: "#000000",
    };
    baseline.entities[0].geometry = {
      kind: "custom",
      detail: "refined",
      parts: [part],
    };
    const run = transaction(baseline, "Make the surface a matte black");
    run.apply({
      type: "set_geometry",
      id: "lantern",
      geometry: {
        kind: "custom",
        detail: "refined",
        parts: [{ ...part, color: "#111111", roughness: 0.8 }],
      },
    });
    expect(() =>
      run.apply({
        type: "set_geometry",
        id: "lantern",
        geometry: {
          kind: "custom",
          detail: "refined",
          parts: [{ ...part, scale: [2, 1, 1] }],
        },
      }),
    ).toThrow(/shape or behavior/);
  });

  it("keeps the original entity and game when replacing the selected geometry", () => {
    const baseline = world();
    const run = transaction(baseline, "Turn this into a mushroom");
    run.apply({
      type: "set_geometry",
      id: "lantern",
      geometry: { kind: "mushroom", detail: "refined" },
    });
    run.apply({ type: "set_label", id: "lantern", label: "Mushroom" });
    const saved = committed(run.apply(commit), baseline);
    expect(saved.entities[0]).toMatchObject({
      id: "lantern",
      label: "Mushroom",
      geometry: { kind: "mushroom" },
    });
    expect(saved.entities[1]).toEqual(baseline.entities[1]);
    expect(saved.game).toEqual(baseline.game);
    assertAuthoringEditBase(run.scope, structuredClone(baseline));
    expect(() => assertAuthoringEditBase(run.scope, saved)).toThrow(
      /world changed/,
    );
    expect(() =>
      assertAuthoringEditBase(run.scope, {
        ...baseline,
        entities: [
          { ...baseline.entities[0], color: "#001122" },
          baseline.entities[1],
        ],
      }),
    ).toThrow(/world changed/);
  });

  it("permits scope-bound group edits but keeps parent and sibling groups untouched", () => {
    const baseline = world();
    baseline.groups = [
      group("parent"),
      group("section", "parent"),
      group("sibling", "parent"),
    ];
    baseline.entities[0].parentId = "section";
    baseline.entities[1].parentId = "sibling";
    const run = transaction(baseline, "Move this group upward", "section");
    expect(() =>
      run.apply({
        type: "set_group_transform",
        id: "parent",
        position: [0, 3, 0],
      }),
    ).toThrow(AuthoringEditScopeError);
    run.apply({
      type: "set_group_transform",
      id: "section",
      position: [0, 2, 0],
    });
    expect(run.apply(commit).groups).toEqual([
      baseline.groups[0],
      { ...baseline.groups[1], position: [0, 2, 0] },
      baseline.groups[2],
    ]);
  });

  it("requires replacement parts to remain inside a group owning the selected model", () => {
    const baseline = world();
    const run = transaction(baseline, "Add a handle component to this lantern");
    const wrapper = group("lantern-parts");
    run.apply({ type: "create_group", group: wrapper });
    expect(() => run.apply(commit)).toThrow(/attached to the selected model/);
    expect(() =>
      run.apply({ type: "reserve_entity", entity: object("handle", "Handle") }),
    ).toThrow(/belong to the selected model/);
    run.apply({
      type: "set_parent",
      id: "lantern",
      parentId: wrapper.id,
      keepWorldTransform: true,
    });
    run.apply({
      type: "reserve_entity",
      entity: object("handle", "Handle", wrapper.id),
    });
    expect(() => run.apply(commit)).toThrow(/unfinished/);
    run.apply({
      type: "set_geometry",
      id: "handle",
      geometry: { kind: "arch", detail: "refined" },
    });
    expect(run.apply(commit).entities).toMatchObject([
      { id: "lantern", parentId: wrapper.id },
      baseline.entities[1],
      { id: "handle", parentId: wrapper.id, stage: "ready" },
    ]);
  });

  it("permits standalone additions explicitly requested alongside the selection", () => {
    const baseline = world();
    const groupId = "nearby-display";
    const newPart = object("nearby-rail", "Nearby Rail", groupId);
    const standalone = transaction(
      baseline,
      "Add a satin brass rail beside it",
    );
    expect(standalone.scope).toMatchObject({
      kind: "selected",
      allowStandaloneAdditions: true,
    });
    expect(() => standalone.apply(recolor)).toThrow(AuthoringEditScopeError);
    standalone.apply({ type: "create_group", group: group(groupId) });
    standalone.apply({ type: "reserve_entity", entity: newPart });
    standalone.apply({
      type: "set_geometry",
      id: newPart.id,
      geometry: { kind: "platform", detail: "refined" },
    });
    expect(standalone.apply(commit).entities.slice(0, 2)).toEqual(
      baseline.entities,
    );

    const mixed = transaction(
      baseline,
      "Move the Lantern and add a nickel hook",
    );
    mixed.apply({ type: "set_transform", id: "lantern", position: [1, 0, 0] });
    mixed.apply({
      type: "reserve_entity",
      entity: object("hook", "Nickel hook"),
    });
    expect(() =>
      mixed.apply({ type: "remove_entity", id: "pedestal" }),
    ).toThrow(AuthoringEditScopeError);
    expect(() =>
      mixed.apply({
        type: "reserve_entity",
        entity: object("pedestal", "Replacement"),
      }),
    ).toThrow(AuthoringEditScopeError);
    expect(() =>
      transaction(baseline, "Paint this red").apply({
        type: "reserve_entity",
        entity: object("new", "Unexpected"),
      }),
    ).toThrow(AuthoringEditScopeError);
  });

  it("requires local detachment where geometry is linked outside the selection", () => {
    const baseline = world();
    baseline.entities.push({
      ...baseline.entities[0],
      id: "copy",
      label: "Copy",
      geometrySourceId: "lantern",
    });
    const source = transaction(baseline, "Recolor the lantern red");
    expect(() => source.apply(recolor)).toThrow(/shares geometry/);
    expect(() =>
      source.apply({ type: "make_instance_unique", id: "lantern" }),
    ).toThrow(/shares geometry/);
    const instance = transaction(baseline, "Recolor this red", "copy");
    instance.apply({ type: "make_instance_unique", id: "copy" });
    instance.apply({ ...recolor, id: "copy" });
    const saved = instance.apply(commit);
    expect(saved.entities[0]).toEqual(baseline.entities[0]);
    expect(saved.entities[2].geometrySourceId).toBeUndefined();
    expect(saved.entities[2].color).toBe(recolor.color);
  });

  it("rejects ambiguous named targets and honors a named descendant", () => {
    const baseline = world();
    for (const selected of ["lantern", undefined]) {
      const scope = deriveAuthoringEditScope(
        "Recolor the Stone Stand blue",
        selected,
        baseline,
      );
      expect(scope).toMatchObject({ kind: "selected", targetId: "pedestal" });
      expect(() =>
        assertAuthoringEditCommand(scope, baseline, recolor),
      ).toThrow(AuthoringEditScopeError);
    }
    expect(() =>
      deriveAuthoringEditScope(
        "Make this red and recolor the Stone Stand blue",
        "lantern",
        baseline,
      ),
    ).toThrow(/another object/);
    expect(() =>
      deriveAuthoringEditScope(
        "Adjust the Lantern and the Stone Stand",
        "lantern",
        baseline,
      ),
    ).toThrow(/multiple objects/);
    baseline.groups = [group("assembly")];
    baseline.entities.forEach((entity) => {
      entity.parentId = "assembly";
    });
    const scoped = transaction(baseline, "Recolor the Lantern red", "assembly");
    expect(() => scoped.apply({ ...recolor, id: "pedestal" })).toThrow(
      AuthoringEditScopeError,
    );
    expect(scoped.apply(recolor).entities[0].color).toBe(recolor.color);
  });

  it("asks for a target when a definite named object is missing", () => {
    const baseline = world();
    baseline.entities[0].label = "Lantern body";
    baseline.entities[1].label = "Lantern stand";
    for (const prompt of [
      "Paint the Observatory sundial red.",
      "Paint the observatory sundial red.",
      'Paint "Observatory sundial" red.',
      "Paint this red and the Observatory sundial blue.",
    ]) {
      expect(() =>
        deriveAuthoringEditScope(prompt, "lantern", baseline),
      ).toThrow("The named object could not be found.");
    }
    expect(
      deriveAuthoringEditScope(
        "Paint the Lantern stand cobalt blue.",
        "lantern",
        baseline,
      ),
    ).toMatchObject({ targetId: "pedestal" });
    expect(
      deriveAuthoringEditScope(
        "Paint this copper and keep its shape unchanged.",
        "lantern",
        baseline,
      ),
    ).toMatchObject({ targetId: "lantern" });
  });

  it("continues to accept named recipe parts and local shape details", () => {
    const baseline = world();
    baseline.entities[0].geometry = {
      kind: "generated",
      collision: "none",
      detail: "refined",
      job: {
        backend: "browser-manifold",
        recipe: {
          version: 1,
          revision: 0,
          output: "observatory-lens",
          nodes: [{ id: "observatory-lens", kind: "box", size: [1, 1, 1] }],
        },
      },
    };
    for (const prompt of [
      "Make the observatory lens wider.",
      "Round the top of this lantern.",
      "Polish the outer shell.",
      "Make the surface a matte black.",
    ]) {
      expect(
        deriveAuthoringEditScope(prompt, "lantern", baseline),
      ).toMatchObject({ targetId: "lantern" });
    }
  });

  it("recognizes the selection’s primitive kind and context about the world", () => {
    const baseline = world();
    baseline.entities[0].label = "Friendly tree";
    baseline.entities[0].geometry = { kind: "tree", detail: "refined" };
    for (const prompt of [
      "Recolor the tree",
      "Make the tree taller.",
      "Make the little world coherent and readable.",
    ]) {
      expect(
        deriveAuthoringEditScope(prompt, "lantern", baseline),
      ).toMatchObject({
        kind: "selected",
        targetId: "lantern",
      });
    }
  });

  describe("natural names for the selected object", () => {
    const asset = (id: string, label: string, assetId: string): Entity => ({
      ...object(id, label),
      geometry: {
        kind: "asset",
        assetId: assetId as AssetId,
        detail: "refined",
      },
    });
    // Real manifest labels: catalog scene kits label every instance with
    // the asset label, so repeated labels are normal.
    function catalogWorld() {
      return projectSchema.parse({
        ...blankProject(),
        revision: 4,
        entities: [
          asset("t1", "Tree / default", "kenney.nature.tree-default"),
          asset("t2", "Tree / default", "kenney.nature.tree-default"),
          asset("fence-1", "Fence / gate", "kenney.nature.fence-gate"),
          asset("fence-2", "Fence / gate", "kenney.nature.fence-gate"),
          asset("shroom", "Mushroom / red", "kenney.nature.mushroom-red"),
          asset("canoe-1", "Canoe", "kenney.nature.canoe"),
          asset("canoe-2", "Canoe", "kenney.nature.canoe"),
          object("lantern", "Lantern"),
        ],
      });
    }
    const cases: [string, string][] = [
      ["Make the tree taller", "t1"],
      ["make the tree pink", "t2"],
      ["make the mushroom bigger", "shroom"],
      ["make the fence taller", "fence-1"],
      ["paint the fence blue", "fence-2"],
      ["Make the canoe red", "canoe-1"],
      ["Move the tree to the left", "t1"],
      ["Make the tree glow", "t2"],
      ["Make the big trees taller", "t1"],
      ["Make the fence gate wider", "fence-2"],
      ["Rotate the canoe 90 degrees", "canoe-2"],
      // The selection's noun heads the subject, whatever follows it.
      ["Move the tree next to the canoe", "t1"],
      ["Move the tree behind the canoe", "t1"],
      ["Move the tree closer to the fence", "t2"],
      ["Move the tree near the mushroom", "t1"],
      ["Make the tree's leaves orange", "t1"],
      ["Make the tree snowy", "t2"],
      ["Make the tree enormous", "t1"],
      ["Make the tree disappear", "t1"],
      ["Make the tree autumn colored", "t2"],
      ["Make the tree have red leaves", "t1"],
    ];
    it.each(cases)("resolves “%s” to the selected %s", (prompt, selected) => {
      expect(
        deriveAuthoringEditScope(prompt, selected, catalogWorld()),
      ).toMatchObject({
        kind: "selected",
        selectedId: selected,
        targetId: selected,
      });
    });

    it("treats repeated primitive labels the same way", () => {
      const baseline = projectSchema.parse({
        ...blankProject(),
        revision: 2,
        entities: [
          {
            ...object("tree-a", "Tree"),
            geometry: { kind: "tree", detail: "refined" },
          },
          {
            ...object("tree-b", "Tree"),
            geometry: { kind: "tree", detail: "refined" },
          },
          object("lantern", "Lantern"),
        ],
      });
      for (const prompt of [
        "Make the tree taller",
        "make the tree pink",
        "Move the tree to the left",
        "Recolor the tree",
      ])
        expect(
          deriveAuthoringEditScope(prompt, "tree-a", baseline),
        ).toMatchObject({ kind: "selected", targetId: "tree-a" });
      expect(
        deriveAuthoringEditScope("Make the tree taller", "tree-b", baseline),
      ).toMatchObject({ targetId: "tree-b" });
      // A catalog tree beside a primitive "Tree" is still the tree meant.
      const mixed = projectSchema.parse({
        ...baseline,
        entities: [
          ...baseline.entities.slice(1),
          {
            ...object("t1", "Tree / default"),
            geometry: {
              kind: "asset",
              assetId: "kenney.nature.tree-default",
              detail: "refined",
            },
          },
        ],
      });
      expect(
        deriveAuthoringEditScope("Make the tree taller", "t1", mixed),
      ).toMatchObject({ targetId: "t1" });
    });

    it("still refuses names that do not describe the selection", () => {
      const baseline = catalogWorld();
      expect(() =>
        deriveAuthoringEditScope(
          "Paint the Observatory sundial red",
          "lantern",
          baseline,
        ),
      ).toThrow("The named object could not be found.");
      // "Tree house" names a house when the world has one.
      const withHouse = projectSchema.parse({
        ...baseline,
        entities: [...baseline.entities, object("house", "House")],
      });
      expect(() =>
        deriveAuthoringEditScope("Make the tree house bigger", "t1", withHouse),
      ).toThrow("The named object could not be found.");
      expect(
        deriveAuthoringEditScope(
          "Move the house next to the tree",
          "t1",
          withHouse,
        ),
      ).toMatchObject({ targetId: "house" });
      expect(() =>
        deriveAuthoringEditScope("Paint the canoe red", "t1", baseline),
      ).toThrow(
        expect.objectContaining({
          code: "ambiguous-target",
          candidateIds: ["canoe-1", "canoe-2"],
        }),
      );
      expect(() =>
        deriveAuthoringEditScope(
          "Make the tree taller and paint the fence blue",
          "t1",
          baseline,
        ),
      ).toThrow(AuthoringEditScopeError);
      // A uniquely and more specifically named object still wins.
      expect(
        deriveAuthoringEditScope("Paint the Lantern red", "t1", baseline),
      ).toMatchObject({ targetId: "lantern" });
    });

    it("weighs another object's own name against the selection's label", () => {
      const baseline = projectSchema.parse({
        ...blankProject(),
        revision: 3,
        entities: [
          // A lantern built from a rock primitive is still called Lantern.
          object("lantern", "Lantern"),
          object("rock", "Rock"),
          object("red-crystal", "Red crystal"),
          object("crystal", "Crystal"),
        ],
      });
      expect(
        deriveAuthoringEditScope("Make the rock bigger", "lantern", baseline),
      ).toMatchObject({ targetId: "rock" });
      // Words of the selection's own label keep pointing at the selection.
      expect(
        deriveAuthoringEditScope(
          "Make the crystal blue",
          "red-crystal",
          baseline,
        ),
      ).toMatchObject({ targetId: "red-crystal" });
      expect(
        deriveAuthoringEditScope("Make the crystal blue", undefined, baseline),
      ).toMatchObject({ targetId: "crystal" });
    });

    it("asks which object a name means when nothing is selected", () => {
      let error: unknown;
      try {
        deriveAuthoringEditScope(
          "Make the canoe red",
          undefined,
          catalogWorld(),
        );
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(AuthoringEditScopeError);
      expect(error).toMatchObject({
        code: "ambiguous-target",
        candidateIds: ["canoe-1", "canoe-2"],
        message: expect.stringMatching(/Tap the one you mean/),
      });
    });

    it("asks for a selection before an object-level “this” or “it”", () => {
      const baseline = catalogWorld();
      const require = { requireSelectedObject: true };
      for (const prompt of [
        "Make this a giant pink mushroom",
        "Make that a crystal",
        "Make this a canoe with a sail",
        "Paint it blue",
        "Make this bigger",
        "Make this tree taller",
        "Delete this",
      ])
        expect(() =>
          deriveAuthoringEditScope(prompt, undefined, baseline, require),
        ).toThrow(expect.objectContaining({ code: "needs-selection" }));
      for (const prompt of [
        "Make it night",
        "Make it a racing game",
        "Make this more fun",
        "Make it harder",
        "Add three more canoes",
        // "It" is the object the same request creates.
        "Add a tower and paint it blue",
        "Create a castle and paint it gray",
        "Place a boat on the water, then paint it red",
        "Build a bridge over the pond and make it wooden",
        "Add a red barn and make it a bakery",
        "Add a dragon and make it fly",
        "Add a big tree and rotate it 45 degrees",
        // Restyling the whole world.
        "Make it a jungle",
        "Make it a maze",
        "make it an obstacle course",
        "Make it a spooky forest",
        "Make this a winter wonderland",
        "Make this an underwater kingdom",
        "Make it a farm with animals",
        "Make it snowy",
      ])
        expect(
          deriveAuthoringEditScope(prompt, undefined, baseline, require),
        ).toMatchObject({ kind: "project" });
      // Saved runs and reviews keep their original scope.
      expect(
        deriveAuthoringEditScope(
          "Make this a giant pink mushroom",
          undefined,
          baseline,
        ),
      ).toMatchObject({ kind: "project" });
      expect(
        deriveAuthoringEditScope(
          "Make this a giant pink mushroom",
          "t1",
          baseline,
          require,
        ),
      ).toMatchObject({ kind: "selected", targetId: "t1" });
    });
  });

  it("does not mistake a color in a shape creation request for a recolor", () => {
    const baseline = world();
    const selected = transaction(
      baseline,
      "Create an organic study with an orange ribbon tapering to a rounded tip.",
    );
    expect(selected.scope.intent).not.toBe("material");
    expect(() =>
      selected.apply({
        type: "set_geometry",
        id: "lantern",
        geometry: { kind: "arch", detail: "refined" },
      }),
    ).not.toThrow();
    expect(
      deriveAuthoringEditScope(
        "Build a garden beside the Lantern",
        undefined,
        baseline,
      ),
    ).toMatchObject({ kind: "project" });
    expect(
      deriveAuthoringEditScope("Create a separate garden", undefined, baseline),
    ).not.toHaveProperty("redesign");
  });

  it("allows explicitly named environment fields and explicitly whole-world edits", () => {
    const baseline = world();
    const sky = transaction(baseline, "Make the sky pink");
    expect(() =>
      sky.apply({ type: "set_environment", sky: "#ff3344", ground: "#555555" }),
    ).toThrow(/environment/);
    expect(
      sky.apply({ type: "set_environment", sky: "#ff3344" }).environment,
    ).toEqual({ ...baseline.environment, sky: "#ff3344" });
    expect(
      deriveAuthoringEditScope(
        "Rebuild the entire world from scratch",
        "lantern",
        baseline,
      ),
    ).toMatchObject({ kind: "project", redesign: true });
    expect(
      deriveAuthoringEditScope(
        "Do not replace the whole world. Make this red",
        "lantern",
        baseline,
      ).kind,
    ).toBe("selected");
    expect(
      deriveAuthoringEditScope(
        "Replace the entire world's lighting",
        "lantern",
        baseline,
      ).kind,
    ).toBe("selected");
    expect(
      deriveAuthoringEditScope(
        "Rebuild the entire world but keep the Lantern",
        "lantern",
        baseline,
      ).kind,
    ).toBe("selected");
  });
});

describe("requests about how the selected object moves", () => {
  // The flagship island: three moving platforms, five crystals, a portal.
  function island() {
    return projectSchema.parse({
      ...blankProject(),
      revision: 3,
      entities: fixtureEntities(),
    });
  }
  function modernIsland() {
    const game = [...fixtureVariantCommands("modern")].find(
      (command) => command.type === "set_game",
    );
    return projectSchema.parse({
      ...blankProject(),
      revision: 3,
      entities: modernFixtureEntities(),
      game: game?.type === "set_game" ? game.game : undefined,
    });
  }
  const slower = {
    type: "set_behavior",
    id: "platform-1",
    behavior: { type: "move", speed: 0.3, amplitude: 0.8, axis: "x" },
  } as const;

  it.each([
    "make it move",
    "Make it spin",
    "make it float up and down",
    "make this slower",
    "make it move faster",
    "make it rotate slowly",
    "make it hover",
    "make the platform move side to side",
    "Make this platform move",
    "Make it move at half speed",
    "make it move back and forth",
    "make it bounce",
    "Make the moving platform faster",
    "make it stop moving",
    // A word that names the object does not hide the request.
    "Make the red platform slower",
    "Make the slow platform faster",
    "make the platform slow down",
    "Give it a fast spin",
    "Paint it red, make it spin",
    "Keep it pink, make it spin",
    "Make it pink and fast",
  ])("lets “%s” change the selection’s behavior", (prompt) => {
    const scope = deriveAuthoringEditScope(prompt, "platform-1", island());
    expect(scope).toMatchObject({
      kind: "selected",
      targetId: "platform-1",
      allowBehavior: true,
    });
    const run = transaction(island(), prompt, "platform-1");
    expect(run.apply(slower).entities[4].behavior).toEqual(slower.behavior);
  });

  it.each([
    "move it left 2 meters",
    "move it next to the pond",
    "make it pink",
    "Paint the moving platform red",
    "Rotate it 90 degrees",
    "Move it to the left",
    "Move it",
    "make it bigger",
    "Turn it pink",
    "make it turn pink",
    "make it solid blue",
    "Keep it moving and make it taller",
    // Look-only requests that mention motion to name the object or the pace.
    "Make the slow platform pink",
    "Make the fast platform pink",
    "Make the bouncy platform pink",
    "Make the static platform blue",
    "Make the solid platform blue",
    "Give it a fast red stripe",
    "Make it pink, fast",
    "Make it pink fast",
    "Make it pink, keep it moving",
    "Make it pink while keeping it moving",
    "Make the slow platform bigger",
    "Move it left, slowly",
  ])("keeps “%s” from changing behavior", (prompt) => {
    const scope = deriveAuthoringEditScope(prompt, "platform-1", island());
    expect(scope).toMatchObject({ kind: "selected", allowBehavior: false });
    // Nor may it change the object's motion in the game program.
    expect(scope.kind === "selected" && [...scope.gameActions]).toEqual([]);
    const baseline = island();
    const run = transaction(baseline, prompt, "platform-1");
    expect(() => run.apply(slower)).toThrow(UnrequestedBehaviorError);
    // The result check refuses the same change if a command slips through.
    expect(() =>
      assertAuthoringEditResult(run.scope, {
        ...baseline,
        revision: 4,
        entities: baseline.entities.map((entity) =>
          entity.id === "platform-1"
            ? { ...entity, behavior: slower.behavior }
            : entity,
        ),
      }),
    ).toThrow(UnrequestedBehaviorError);
  });

  it("explains a refused movement change in plain words", () => {
    const look = transaction(island(), "make it pink", "platform-1");
    expect(() => look.apply(slower)).toThrow(
      "This edit was limited to the object’s look, so I didn’t change how it moves. Nothing was changed.",
    );
    const size = transaction(island(), "make it bigger", "platform-1");
    expect(() => size.apply(slower)).toThrow(
      "This edit didn’t ask to change how the object moves, so I left its movement as it was. Nothing was changed.",
    );
    // An unchanged behavior is not a movement change.
    expect(() =>
      look.apply({
        type: "set_behavior",
        id: "platform-1",
        behavior: island().entities[4].behavior!,
      }),
    ).not.toThrow();
  });

  it("slows the named middle platform and adds two crystals with nothing selected", () => {
    const prompt = "Make the middle platform slower and add two more crystals";
    const baseline = island();
    const run = transaction(baseline, prompt, null);
    expect(run.scope).toMatchObject({
      kind: "selected",
      targetId: "platform-1",
      allowBehavior: true,
      allowStandaloneAdditions: true,
    });
    for (const command of fixtureEdit(baseline, prompt)) run.apply(command);
    const after = run.draft();
    expect(
      after.entities.find(({ id }) => id === "platform-1")?.behavior,
    ).toMatchObject({ type: "move", speed: 0.3 });
    expect(
      after.entities.filter(({ behavior }) => behavior?.type === "collect"),
    ).toHaveLength(7);
    expect(after.messages.at(-1)?.text).toMatch(/^Done\./);
    // Nothing else moves faster or slower.
    expect(after.entities.find(({ id }) => id === "platform-0")).toEqual(
      baseline.entities.find(({ id }) => id === "platform-0"),
    );
  });

  it("slows only the selected platform's own path in a shared start rule", () => {
    const prompt = "Make the middle platform slower and add two more crystals";
    const baseline = modernIsland();
    const rules = baseline.game!.rules;
    const paths = rules[0];
    expect(paths.actions.map((action) => action.type)).toEqual([
      "move_path",
      "move_path",
      "move_path",
    ]);
    const withPath = (index: number, change: Record<string, unknown>) => ({
      ...baseline.game!,
      rules: [
        {
          ...paths,
          actions: paths.actions.map((action, i) =>
            i === index ? { ...action, ...change } : action,
          ),
        },
        ...rules.slice(1),
      ],
    });
    const run = transaction(baseline, prompt, null);
    // Another platform's path, or a non-motion field, stays fixed.
    expect(() =>
      run.apply({ type: "set_game", game: withPath(0, { duration: 4 }) }),
    ).toThrow(/game rules/);
    expect(() =>
      run.apply({
        type: "set_game",
        game: withPath(1, { entityId: "platform-0", duration: 4 }),
      }),
    ).toThrow(/game rules/);
    expect(() =>
      run.apply({
        type: "set_game",
        game: { ...withPath(1, { duration: 4 }), instructions: "Changed." },
      }),
    ).toThrow(/game rules/);
    const slowed = withPath(1, { duration: 4 });
    expect(run.apply({ type: "set_game", game: slowed }).game).toEqual(slowed);
    for (const command of fixtureEdit(baseline, prompt)) run.apply(command);
    expect(
      run
        .draft()
        .entities.filter(({ behavior }) => behavior?.type === "collect"),
    ).toHaveLength(7);
    const durations = run
      .draft()
      .game!.rules[0].actions.map((action) =>
        action.type === "move_path" ? action.duration : undefined,
      );
    expect(durations).toEqual([2, 4, 2]);

    // A request about the platform's look cannot touch its motion.
    const look = transaction(baseline, "Make the middle platform pink", null);
    expect(() => look.apply({ type: "set_game", game: slowed })).toThrow(
      /game rules/,
    );
  });

  it("counts two more crystals in a typed game's collect goal", () => {
    const prompt = "Make the middle platform slower and add two more crystals";
    const baseline = modernIsland();
    const run = transaction(baseline, prompt, null);
    for (const command of fixtureEdit(baseline, prompt)) run.apply(command);
    const game = run.draft().game!;
    expect(
      game.rules.flatMap(({ trigger }) =>
        trigger.type === "collect" ? [trigger.entityId] : [],
      ),
    ).toEqual([
      ...[0, 1, 2, 3, 4].map((i) => `crystal-${i}`),
      "crystal-3-0",
      "crystal-3-1",
    ]);
    expect(
      game.rules.find(({ id }) => id === "portal-win")?.conditions,
    ).toEqual([
      {
        operand: { type: "variable", name: "crystals" },
        comparison: "gte",
        value: 7,
      },
    ]);
    expect(game.instructions).toBe(
      "Walk forward to collect all seven crystals, then enter the portal to win.",
    );
    expect(
      game.rules[0].actions.map((action) =>
        action.type === "move_path" ? action.duration : undefined,
      ),
    ).toEqual([2, 4, 2]);
  });

  it("keeps new objects' rules to adding to the game's own counters", () => {
    const prompt = "Make the middle platform slower and add two more crystals";
    const baseline = modernIsland();
    const base = baseline.game!;
    type Rule = (typeof base.rules)[number];
    // Two fresh crystals, reserved through the scoped edit.
    const withCrystals = () => {
      const run = transaction(baseline, prompt, null);
      for (const command of fixtureEdit(baseline, prompt))
        if (command.type === "reserve_entity" || command.type === "set_geometry")
          run.apply(command);
      return run;
    };
    const collect = (
      entityId: string,
      actions: Rule["actions"] = [
        { type: "add_variable", name: "crystals", amount: 1 },
        { type: "add_score", amount: 1 },
      ],
    ): Rule => ({
      id: `collect-${entityId}`,
      trigger: { type: "collect", entityId },
      conditions: [],
      actions,
    });
    const goalAt = (value: number): Rule[] =>
      base.rules.map((rule) =>
        rule.id === "portal-win"
          ? {
              ...rule,
              conditions: [
                {
                  operand: { type: "variable", name: "crystals" },
                  comparison: "gte",
                  value,
                },
              ],
            }
          : rule,
      );
    const fresh = [collect("crystal-3-0"), collect("crystal-3-1")];
    const game = (
      rules: Rule[],
      instructions = base.instructions,
    ): NonNullable<Project["game"]> => ({ ...base, instructions, rules });
    const seven =
      "Walk forward to collect all 7 crystals, then enter the portal to win.";
    const goal = goalAt(7);

    // New rules may sit before the goal; the count may be a digit.
    const interleaved = [...goal.slice(0, -1), ...fresh, goal.at(-1)!];
    expect(
      withCrystals().apply({
        type: "set_game",
        game: game(interleaved, seven),
      }).game?.rules,
    ).toHaveLength(base.rules.length + 2);
    // The new crystals may stay optional, leaving the goal as it was.
    expect(() =>
      withCrystals().apply({
        type: "set_game",
        game: game([...base.rules, ...fresh]),
      }),
    ).not.toThrow();

    const refused: [string, NonNullable<Project["game"]>][] = [
      [
        "a new rule on an existing crystal",
        game([
          ...base.rules,
          ...fresh,
          { ...collect("crystal-0"), id: "collect-again" },
        ]),
      ],
      [
        "a new rule that wins the game",
        game([
          ...base.rules,
          fresh[0],
          collect("crystal-3-1", [{ type: "win" }]),
        ]),
      ],
      [
        "a new rule that sets a counter",
        game([
          ...base.rules,
          fresh[0],
          collect("crystal-3-1", [
            { type: "set_variable", name: "crystals", value: 5 },
          ]),
        ]),
      ],
      [
        "a new rule that adds to a missing counter",
        game([
          ...base.rules,
          fresh[0],
          collect("crystal-3-1", [
            { type: "add_variable", name: "gems", amount: 1 },
          ]),
        ]),
      ],
      [
        "a new rule that takes points away",
        game([
          ...base.rules,
          fresh[0],
          collect("crystal-3-1", [{ type: "add_score", amount: -1 }]),
        ]),
      ],
      [
        "a new rule with a condition",
        game([
          ...base.rules,
          fresh[0],
          { ...fresh[1], conditions: goal.at(-1)!.conditions },
        ]),
      ],
      ["a goal raised too far", game([...goalAt(8), ...fresh])],
      ["a goal lowered", game([...goalAt(3), ...fresh])],
      ["a goal raised with no new crystals", game(goalAt(7))],
      [
        "instructions rewritten beyond the count",
        game(
          [...goal, ...fresh],
          "Walk forward to collect all seven gems, then enter the portal to win.",
        ),
      ],
      [
        "instructions recounted by the wrong amount",
        game(
          [...goal, ...fresh],
          "Walk forward to collect all nine crystals, then enter the portal to win.",
        ),
      ],
      [
        "existing rules reordered",
        game([goal[1], goal[0], ...goal.slice(2), ...fresh]),
      ],
    ];
    for (const [label, next] of refused)
      expect(
        () => withCrystals().apply({ type: "set_game", game: next }),
        label,
      ).toThrow(/game rules/);

    // A world without a game program cannot gain one this way.
    const legacy = island();
    const legacyRun = transaction(legacy, prompt, null);
    for (const command of fixtureEdit(legacy, prompt))
      if (command.type === "reserve_entity" || command.type === "set_geometry")
        legacyRun.apply(command);
    expect(() =>
      legacyRun.apply({
        type: "set_game",
        game: { variables: [], rules: [collect("crystal-3-0", [{ type: "add_score", amount: 1 }])] },
      }),
    ).toThrow(/game rules/);
  });

  it("adds a start rule that moves only the selected object", () => {
    const baseline = modernIsland();
    const spin = {
      id: "spin-crystal",
      trigger: { type: "start" },
      conditions: [],
      actions: [
        {
          type: "animate_transform",
          entityId: "crystal-0",
          channel: "rotation",
          mode: "ping-pong",
          keyframes: [
            { seconds: 0, value: [0, 0, 0], easing: "linear" },
            { seconds: 2, value: [0, 6.28, 0], easing: "linear" },
          ],
        },
      ],
    } satisfies NonNullable<Project["game"]>["rules"][number];
    const withRule = (rule: typeof spin | Record<string, unknown>) =>
      ({
        ...baseline.game!,
        rules: [...baseline.game!.rules, rule],
      }) as NonNullable<Project["game"]>;
    const run = transaction(baseline, "Make it spin", "crystal-0");
    expect(() =>
      run.apply({
        type: "set_game",
        game: withRule({
          ...spin,
          actions: [{ ...spin.actions[0], entityId: "crystal-1" }],
        }),
      }),
    ).toThrow(/game rules/);
    expect(() =>
      run.apply({
        type: "set_game",
        game: withRule({
          ...spin,
          actions: [...spin.actions, { type: "add_score", amount: 3 }],
        }),
      }),
    ).toThrow(/game rules/);
    expect(() =>
      run.apply({
        type: "set_game",
        game: withRule({
          ...spin,
          conditions: [
            {
              operand: { type: "variable", name: "crystals" },
              comparison: "gte",
              value: 1,
            },
          ],
        }),
      }),
    ).toThrow(/game rules/);
    expect(
      run.apply({ type: "set_game", game: withRule(spin) }).game?.rules,
    ).toHaveLength(baseline.game!.rules.length + 1);
    const paint = transaction(baseline, "Make it pink", "crystal-0");
    expect(() =>
      paint.apply({ type: "set_game", game: withRule(spin) }),
    ).toThrow(/game rules/);
  });

  it("changes behavior and color together but keeps the shape fixed", () => {
    for (const prompt of [
      "Make it pink and make it spin",
      "Make the middle platform pink and slower",
    ]) {
      const run = transaction(island(), prompt, "platform-1");
      expect(run.scope).toMatchObject({
        intent: "material",
        allowBehavior: true,
      });
      run.apply({ type: "set_material", id: "platform-1", color: "#ed99b5" });
      run.apply(slower);
      expect(() =>
        run.apply({
          type: "set_geometry",
          id: "platform-1",
          geometry: { kind: "mushroom", detail: "refined" },
        }),
      ).toThrow(/shape or behavior/);
    }
  });

  it("tells the model whether the request may change movement", () => {
    const editScope = (prompt: string) => {
      const project = island();
      const messages = buildProviderMessages({
        project,
        prompt,
        selected: "platform-1",
        localModeling: false,
        browserModeling: false,
        assetPolicy: deriveAssetPolicy(prompt, "platform-1", project),
        assetCatalog: [],
        outputFormat: "ndjson",
      });
      return JSON.parse(String(messages[1].content)).editScope;
    };
    expect(editScope("make it spin")).toMatchObject({
      targetId: "platform-1",
      allowed: ["behavior"],
      rule: expect.stringContaining("Movement may change only"),
    });
    const look = editScope("make it pink");
    expect(look).not.toHaveProperty("allowed");
    expect(look.rule).toContain("Keep behavior and motion unchanged.");

    // New objects in a typed game may count toward its goal.
    const criterion7 = (project: Project) => {
      const prompt =
        "Make the middle platform slower and add two more crystals";
      const messages = buildProviderMessages({
        project,
        prompt,
        localModeling: false,
        browserModeling: false,
        assetPolicy: deriveAssetPolicy(prompt, undefined, project),
        assetCatalog: [],
        outputFormat: "ndjson",
      });
      return JSON.parse(String(messages[1].content)).editScope;
    };
    expect(criterion7(modernIsland())).toMatchObject({
      allowed: ["behavior", "standaloneAdditions"],
      rule: expect.stringContaining(
        "raise a matching count goal and the count in the instructions",
      ),
    });
    expect(criterion7(island()).rule).not.toContain("count goal");
  });

  it("never lets behavior reach objects outside the selection", () => {
    const run = transaction(island(), "make it spin", "platform-1");
    expect(() => run.apply({ ...slower, id: "platform-0" })).toThrow(
      AuthoringEditScopeError,
    );
  });
});
