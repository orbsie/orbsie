import { describe, expect, it } from "vitest";
import { deriveAuthoringEditScope } from "../src/lib/authoring-edit-scope";
import { fixtureEntities } from "../src/lib/fixtures";
import { blankProject, projectSchema, type Project } from "../src/lib/protocol";
import { editSuggestions, objectNoun } from "../src/lib/selection-suggestions";

// Object kinds a suggestion could name. Each named kind must exist in the
// scene, so chips never ask about platforms or crystals that are not there.
const kinds = [
  "tree",
  "mushroom",
  "platform",
  "crystal",
  "pond",
  "flower",
  "rock",
  "arch",
  "portal",
  "fence",
  "canoe",
  "lantern",
  "gem",
  "coin",
  "star",
];

function world(entities: Project["entities"]): Project {
  return projectSchema.parse({ ...blankProject(), revision: 3, entities });
}

const island = world(fixtureEntities());
const garden = world(fixtureEntities(true));
const catalog = world(
  ["t1", "t2"].map((id) => ({
    id,
    label: "Tree / default",
    position: [0, 0, 0],
    scale: [1, 1, 1],
    color: "#ffffff",
    stage: "ready",
    geometry: {
      kind: "asset",
      assetId: "kenney.nature.tree-default",
      detail: "refined",
    },
  })),
);
const scenes = { island, garden, catalog };

function sceneWords(project: Project) {
  return new Set(
    project.entities.flatMap((entity) =>
      [
        entity.label,
        entity.geometry?.kind ?? "",
        entity.geometry?.kind === "asset" ? entity.geometry.assetId : "",
      ]
        .join(" ")
        .toLowerCase()
        .split(/[^a-z]+/),
    ),
  );
}

describe("edit suggestions", () => {
  for (const [name, project] of Object.entries(scenes)) {
    const present = sceneWords(project);
    const selections = [undefined, ...project.entities.map(({ id }) => id)];
    it(`names only objects present in the ${name} scene`, () => {
      for (const selected of selections) {
        const suggestions = editSuggestions(project, selected);
        expect(suggestions.length).toBeGreaterThan(0);
        expect(suggestions.length).toBeLessThanOrEqual(3);
        for (const { label, prompt } of suggestions)
          for (const kind of kinds)
            if (new RegExp(`\\b${kind}(?:e?s)?\\b`, "i").test(label + prompt))
              expect(
                present,
                `${prompt} names a ${kind} absent from ${name}`,
              ).toContain(kind);
      }
    });

    it(`offers this/it prompts only with a selection in the ${name} scene`, () => {
      for (const { label, prompt } of editSuggestions(project, undefined)) {
        expect(`${label} ${prompt}`).not.toMatch(/\b(?:this|it|that)\b/i);
        // The composer asks for a selection before sending "this"/"it".
        expect(
          deriveAuthoringEditScope(prompt, undefined, project, {
            requireSelectedObject: true,
          }).kind,
        ).toBe("project");
      }
      for (const selected of selections.slice(1))
        for (const { prompt } of editSuggestions(project, selected))
          expect(
            deriveAuthoringEditScope(prompt, selected, project, {
              requireSelectedObject: true,
            }),
          ).toMatchObject({ kind: "selected", targetId: selected });
    });
  }

  it("bases suggestions on the selection and the world's game", () => {
    expect(
      editSuggestions(island, undefined).map(({ prompt }) => prompt),
    ).toEqual([
      "Add 3 more crystals",
      "Make the moving platforms faster",
      "Make the sky a sunset",
    ]);
    expect(editSuggestions(catalog, "t1").map(({ prompt }) => prompt)).toEqual([
      "Make the tree glow",
      "Make it twice as big",
      "Paint it pink",
    ]);
    expect(editSuggestions(island, "platform-1")[0].prompt).toBe(
      "Make it move at half speed",
    );
    expect(editSuggestions(world([]), undefined)).toEqual([]);
    expect(objectNoun("Tree / default")).toBe("tree");
    expect(objectNoun("Crystal 3")).toBe("crystal");
  });
});
