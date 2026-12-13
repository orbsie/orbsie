import { describe, expect, it } from "vitest";
import { deriveAuthoringEditScope } from "../src/lib/authoring-edit-scope";
import {
  AssetPolicyError,
  deriveAssetPolicy,
  deriveScopedAssetPolicy,
  enforceAssetPolicy,
} from "../src/lib/asset-policy";
import {
  applyModelOperation,
  applyOperation,
  blankProject,
  type Command,
  type Project,
} from "../src/lib/protocol";

function entity(id: string, assetPolicy?: "catalog-allowed" | "new-only") {
  return {
    id,
    label: id,
    position: [0, 0, 0] as [number, number, number],
    scale: [1, 1, 1] as [number, number, number],
    color: "#6ead60",
    geometry: { kind: "tree" as const, detail: "refined" as const },
    assetPolicy,
    stage: "ready" as const,
  };
}

const assetGeometry = {
  kind: "asset" as const,
  assetId: "kenney.nature.tree-default" as const,
  detail: "refined" as const,
};

describe("request-scoped asset policy", () => {
  it("protects grid tiles in original worlds and rejects a layout in a selected original edit", () => {
    const project = { ...blankProject(), entities: [entity("tree")] };
    const grid: Command = {
      type: "build_grid_layout",
      id: "orchard",
      label: "Orchard",
      origin: [0, 0, 0],
      cellSize: 1,
      rows: ["F"],
      assetPolicy: "catalog-allowed",
      tiles: [
        {
          key: "F",
          label: "Floor",
          color: "#ffeeaa",
          shape: "box",
          behavior: "static",
          height: 0.2,
        },
      ],
    };
    const context = deriveAssetPolicy(
      "Build a brand-new world from scratch",
      undefined,
      project,
    );
    const command = enforceAssetPolicy(project, grid, context);
    expect(command).toMatchObject({ assetPolicy: "new-only" });
    const result = applyOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: "run",
        operationId: "grid",
        sequence: 1,
        baseRevision: 0,
        command,
      },
      { runId: "run", sequence: 0, seen: new Set() },
    );
    expect(result.project.entities[1]).toMatchObject({
      id: "orchard-r0-c0",
      assetPolicy: "new-only",
    });
    const selected = deriveAssetPolicy(
      "Make this an original model of a sculpture",
      "tree",
      project,
    );
    expect(() => enforceAssetPolicy(project, grid, selected)).toThrow(
      /separate grid layout/,
    );
  });

  it("derives selected and whole-request original scopes conservatively", () => {
    const project = {
      ...blankProject(),
      entities: [entity("tree"), entity("protected", "new-only")],
    };
    expect(
      deriveAssetPolicy("Make this an original mushroom", "tree", project),
    ).toMatchObject({
      requestAssetPolicy: "new-only",
      scope: "selected",
      selectedEntityId: "tree",
      explicitNewRequest: true,
      reason: "prompt",
    });
    expect(
      deriveAssetPolicy(
        "Build a brand-new world from scratch",
        undefined,
        project,
      ),
    ).toMatchObject({
      requestAssetPolicy: "new-only",
      scope: "project",
      explicitNewRequest: true,
    });
    expect(
      deriveAssetPolicy(
        "Make the protected object taller",
        "protected",
        project,
      ),
    ).toMatchObject({
      requestAssetPolicy: "new-only",
      scope: "selected",
      reason: "entity-policy",
    });
    expect(
      deriveAssetPolicy(
        "Keep the original color, just make it warmer",
        "tree",
        project,
      ),
    ).toMatchObject({
      requestAssetPolicy: "catalog-allowed",
      explicitNewRequest: false,
    });
    expect(
      deriveAssetPolicy(
        "Keep the original geometry and recolor it",
        "tree",
        project,
      ).explicitNewRequest,
    ).toBe(false);
    expect(
      deriveAssetPolicy(
        "Do not generate a new model; keep the prepared asset",
        "tree",
        project,
      ).explicitNewRequest,
    ).toBe(false);
    expect(
      deriveAssetPolicy("Build an original model", "tree", project)
        .explicitNewRequest,
    ).toBe(true);
  });

  it("stamps new-only reservations and rejects catalog geometry in whole creations", () => {
    const project = blankProject();
    const context = deriveAssetPolicy(
      "Create a brand-new original world",
      undefined,
      project,
    );
    const procedural: Command = {
      type: "reserve_entity",
      entity: entity("original-tree"),
    };
    expect(enforceAssetPolicy(project, procedural, context)).toMatchObject({
      entity: { assetPolicy: "new-only" },
    });
    expect(() =>
      enforceAssetPolicy(
        project,
        {
          ...procedural,
          entity: {
            ...procedural.entity,
            id: "catalog-tree",
            geometry: assetGeometry,
          },
        },
        context,
      ),
    ).toThrowError(AssetPolicyError);
  });

  it("keeps selected edits scoped and blocks remove/recreate bypasses", () => {
    const project = {
      ...blankProject(),
      entities: [entity("selected"), entity("unrelated")],
    };
    const context = deriveAssetPolicy(
      "Turn this into a new original mushroom",
      "selected",
      project,
    );
    const update: Command = {
      type: "set_geometry",
      id: "selected",
      geometry: { kind: "mushroom", detail: "refined" },
    };
    const stamped = enforceAssetPolicy(project, update, context);
    expect(stamped).toMatchObject({ assetPolicy: "new-only" });
    expect(() =>
      enforceAssetPolicy(
        project,
        { type: "set_geometry", id: "selected", geometry: assetGeometry },
        context,
      ),
    ).toThrowError(AssetPolicyError);
    expect(() =>
      enforceAssetPolicy(
        project,
        { type: "remove_entity", id: "selected" },
        context,
      ),
    ).toThrow(/cannot be removed/);
    expect(() =>
      enforceAssetPolicy(
        project,
        { type: "set_material", id: "unrelated", color: "#ff66aa" },
        context,
      ),
    ).toThrow(/scoped/);
  });

  it("requires a ready non-catalog replacement before an explicit selected commit", () => {
    const project = {
      ...blankProject(),
      entities: [
        {
          ...entity("selected"),
          geometry: assetGeometry,
        },
      ],
    };
    const context = deriveAssetPolicy(
      "Make this an original mushroom",
      "selected",
      project,
    );
    expect(() =>
      enforceAssetPolicy(
        project,
        { type: "commit_revision", message: "done" },
        context,
      ),
    ).toThrow(/original geometry|catalog asset/);
    const replaced = {
      ...project,
      entities: [
        {
          ...project.entities[0],
          assetPolicy: "new-only" as const,
          geometry: { kind: "mushroom" as const, detail: "refined" as const },
          stage: "ready" as const,
        },
      ],
    };
    expect(
      enforceAssetPolicy(
        project,
        {
          type: "set_geometry",
          id: "selected",
          geometry: { kind: "mushroom", detail: "refined" },
        },
        context,
      ),
    ).toMatchObject({ assetPolicy: "new-only" });
    expect(
      enforceAssetPolicy(
        replaced,
        { type: "commit_revision", message: "done" },
        context,
      ),
    ).toEqual({ type: "commit_revision", message: "done" });

    const unchangedProcedural = {
      ...blankProject(),
      entities: [entity("selected")],
    };
    const unchangedContext = deriveAssetPolicy(
      "Make this an original mushroom",
      "selected",
      unchangedProcedural,
    );
    expect(() =>
      enforceAssetPolicy(
        unchangedProcedural,
        { type: "commit_revision", message: "done" },
        unchangedContext,
      ),
    ).toThrow(/original geometry/);
  });

  it("defers a premature new-only mark on a catalog object until its replacement", () => {
    const project = {
      ...blankProject(),
      entities: [{ ...entity("tree-a"), geometry: assetGeometry }],
    };
    const context = deriveAssetPolicy(
      "Make this a giant pink mushroom",
      "tree-a",
      project,
    );
    // Captured Gateway order: transform (marked new-only) before replacement.
    const transform = enforceAssetPolicy(
      project,
      {
        type: "set_transform",
        id: "tree-a",
        position: [-5, 0.05, 3],
        scale: [4, 4, 4],
        assetPolicy: "new-only",
      } as never,
      context,
    );
    expect(transform).not.toHaveProperty("assetPolicy");
    const runId = crypto.randomUUID();
    const apply = (
      current: Project,
      command: unknown,
      cursor: { runId: string; sequence: number; seen: Set<string> },
    ) =>
      applyModelOperation(
        current,
        {
          version: 1,
          projectId: current.id,
          runId,
          operationId: crypto.randomUUID(),
          sequence: cursor.sequence + 1,
          baseRevision: current.revision,
          command,
        },
        cursor,
      );
    const first = apply(project, transform, {
      runId,
      sequence: 0,
      seen: new Set(),
    });
    const moved = first.project;
    expect(moved.entities[0]).toMatchObject({
      scale: [4, 4, 4],
      geometry: assetGeometry,
    });
    const geometry = enforceAssetPolicy(
      moved,
      {
        type: "set_geometry",
        id: "tree-a",
        geometry: { kind: "mushroom", detail: "refined" },
      },
      context,
    );
    const replaced = apply(moved, geometry, first.cursor).project;
    expect(replaced.entities[0]).toMatchObject({
      scale: [4, 4, 4],
      geometry: { kind: "mushroom" },
    });
  });

  it("honors persisted new-only policy even when a model asks to downgrade it", () => {
    const project = {
      ...blankProject(),
      entities: [entity("tree", "new-only")],
    };
    const context = deriveAssetPolicy("Make it green", "tree", project);
    expect(() =>
      enforceAssetPolicy(
        project,
        {
          type: "set_geometry",
          id: "tree",
          geometry: { kind: "tree", detail: "refined" },
          assetPolicy: "catalog-allowed",
        },
        context,
      ),
    ).toThrow(/downgraded/);
    expect(
      enforceAssetPolicy(
        project,
        { type: "remove_entity", id: "tree" },
        context,
      ),
    ).toEqual({ type: "remove_entity", id: "tree" });
  });

  it("allows catalog assets in ordinary requests and preserves unrelated entities", () => {
    const project = blankProject();
    const context = deriveAssetPolicy("Add a tree", undefined, project);
    const reserve: Command = {
      type: "reserve_entity",
      entity: { ...entity("tree"), geometry: assetGeometry },
    };
    const checked = enforceAssetPolicy(project, reserve, context);
    expect(checked).toEqual(reserve);
    const cursor = { runId: "run", sequence: 0, seen: new Set<string>() };
    const applied = applyOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: "run",
        operationId: "one",
        sequence: 1,
        baseRevision: 0,
        command: checked,
      },
      cursor,
    );
    expect(applied.project.entities[0].geometry).toEqual(assetGeometry);
    expect(applied.project.entities[0].assetPolicy).toBeUndefined();
  });
});

it("keeps group edits outside selected original-geometry scope", () => {
  const project = { ...blankProject(), entities: [entity("tree")] };
  const selected = deriveAssetPolicy(
    "Make this an original mushroom",
    "tree",
    project,
  );
  const commands: Command[] = [
    {
      type: "create_group",
      group: { id: "g", label: "Group", position: [0, 0, 0], scale: [1, 1, 1] },
    },
    { type: "set_group_transform", id: "g", position: [1, 0, 0] },
    { type: "remove_group", id: "g" },
    { type: "set_parent", id: "g", parentId: null, keepWorldTransform: true },
  ];
  for (const command of commands) {
    expect(() => enforceAssetPolicy(project, command, selected)).toThrow(
      "scene groups",
    );
    const whole = deriveAssetPolicy(
      "Build a brand-new world from scratch",
      undefined,
      project,
    );
    expect(enforceAssetPolicy(project, command, whole)).toEqual(command);
  }
  expect(() =>
    enforceAssetPolicy(
      project,
      { type: "commit_revision", message: "done" },
      selected,
    ),
  ).toThrow();
});

it("does not allow duplicate commands to import an asset or bypass selected original edits", () => {
  const source = { ...entity("tree"), geometry: assetGeometry };
  const project = { ...blankProject(), entities: [source] };
  const duplicate = {
    type: "duplicate_entity",
    id: "second-tree",
    sourceId: source.id,
    position: [2, 0, 0],
    label: "Second tree",
    linked: true,
  } satisfies Command;
  const originalOnly = deriveAssetPolicy(
    "Build an original forest from scratch",
    undefined,
    project,
  );
  const selected = deriveAssetPolicy(
    "Make this an original mushroom",
    source.id,
    project,
  );
  expect(() => enforceAssetPolicy(project, duplicate, originalOnly)).toThrow(
    /catalog asset/,
  );
  expect(() => enforceAssetPolicy(project, duplicate, selected)).toThrow(
    /outside the selection/,
  );
  expect(
    enforceAssetPolicy(
      project,
      duplicate,
      deriveAssetPolicy("Copy the tree", source.id, project),
    ),
  ).toEqual(duplicate);
});

it("limits anchor mutations to the selected object in original-geometry scope", () => {
  const project = {
    ...blankProject(),
    entities: [entity("tree"), entity("bench")],
  };
  const context = deriveAssetPolicy(
    "Make this an original mushroom",
    "tree",
    project,
  );
  const alignment: Command = {
    type: "align_anchors",
    source: { id: "tree", name: "mount" },
    target: { id: "bench", name: "socket" },
  };
  expect(enforceAssetPolicy(project, alignment, context)).toEqual(alignment);
  for (const command of [
    { ...alignment, source: alignment.target, target: alignment.source },
    {
      type: "set_anchor",
      id: "bench",
      anchor: { name: "socket", position: [0, 0, 0] },
    },
    { type: "remove_anchor", id: "bench", name: "socket" },
  ] satisfies Command[]) {
    expect(() => enforceAssetPolicy(project, command, context)).toThrow(
      /scoped to tree/,
    );
  }
});

it("applies new-only policy to a validated multipart addition without changing the stable target obligation", () => {
  const project: Project = {
    ...blankProject(),
    entities: [entity("tree"), entity("other")],
  };
  const prompt =
    "Replace this with a brand-new original model and add a handle component";
  const editScope = deriveAuthoringEditScope(prompt, "tree", project);
  const policy = deriveAssetPolicy(prompt, "tree", project);
  const wrapper = {
    type: "create_group",
    group: {
      id: "parts",
      label: "Parts",
      position: [0, 0, 0],
      scale: [1, 1, 1],
    },
  } satisfies Command;
  expect(enforceAssetPolicy(project, wrapper, policy, editScope)).toEqual(
    wrapper,
  );
  const staged = { ...project, groups: [wrapper.group], revision: 1 };
  const reserve = {
    type: "reserve_entity",
    entity: { ...entity("handle"), parentId: "parts" },
  } satisfies Command;
  expect(enforceAssetPolicy(staged, reserve, policy, editScope)).toMatchObject({
    entity: { assetPolicy: "new-only" },
  });
  expect(() =>
    enforceAssetPolicy(
      staged,
      { ...reserve, entity: { ...reserve.entity, geometry: assetGeometry } },
      policy,
      editScope,
    ),
  ).toThrow(/cannot use a catalog asset/);
  expect(() =>
    enforceAssetPolicy(
      staged,
      { ...reserve, entity: { ...reserve.entity, parentId: undefined } },
      policy,
      editScope,
    ),
  ).toThrow(/belong to the selected model/);
  expect(() =>
    enforceAssetPolicy(
      staged,
      { type: "commit_revision", message: "Finished" },
      policy,
      editScope,
    ),
  ).toThrow(/completed original geometry/);
});

it("applies original-geometry policy to nearby additions without replacing the placement reference", () => {
  const project = { ...blankProject(), entities: [entity("tree")] };
  const prompt = "Build a new original model beside it.";
  const scope = deriveAuthoringEditScope(prompt, "tree", project);
  const policy = deriveScopedAssetPolicy(prompt, scope, project);
  expect(policy.scope).toBe("project");
  expect(policy.requestAssetPolicy).toBe("new-only");
  expect(policy.selectedEntityId).toBeUndefined();
  expect(() =>
    enforceAssetPolicy(
      project,
      { type: "commit_revision", message: "Done." },
      policy,
      scope,
    ),
  ).not.toThrow();
  expect(() =>
    enforceAssetPolicy(
      project,
      { type: "set_geometry", id: "fresh-part", geometry: assetGeometry },
      policy,
      scope,
    ),
  ).toThrow();
});
