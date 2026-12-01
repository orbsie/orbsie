import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzlibSync } from "fflate";
import { BoxGeometry } from "three";
import { describe, expect, it } from "vitest";
import {
  applyOperation,
  blankProject,
  projectSchema,
  type Command,
  type Cursor,
} from "../src/lib/protocol";
import { GENERATED_SURFACE_ATTRIBUTE } from "../src/lib/generated-materials";
import { isKnownPublicationPath } from "../src/lib/server/publication-artifact";
import { prepareSurfaceMaterialGeometry } from "../src/lib/surface-material-uv";
import {
  findSurfaceMaterial,
  makeSurfaceMaterialIndex,
  readWorldSurfaceMaterials,
  referencedSurfaceMaterials,
  shortlistSurfaceMaterials,
  surfaceMaterialPath,
  surfaceMaterials,
} from "../src/lib/surface-materials";

describe("original texture materials", () => {
  it("offers distinct content-addressed materials with three complete maps", () => {
    expect(surfaceMaterials).toHaveLength(1000);
    expect(new Set(surfaceMaterials.map(({ id }) => id)).size).toBe(1000);
    expect(new Set(surfaceMaterials.map(({ sha256 }) => sha256)).size).toBe(
      1000,
    );
    for (const material of surfaceMaterials) {
      const path = surfaceMaterialPath(material);
      expect(isKnownPublicationPath(path)).toBe(true);
      // All staged cloud maps are decoded and verified by the publisher. The
      // clean-checkout suite exercises the bundled baseline without GCS.
      if (material.storage === "gcs") continue;
      const bytes = readFileSync(new URL(`../public/${path}`, import.meta.url));
      expect(bytes.length).toBe(material.bytes);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(
        material.sha256,
      );
      expect(unzlibSync(bytes).length).toBe(material.size ** 2 * 4 * 3);
    }
    expect(isKnownPublicationPath(`materials/${"0".repeat(64)}.pbr`)).toBe(
      false,
    );
    expect(
      shortlistSurfaceMaterials("A desk in white oak grain").map(
        ({ id }) => id,
      ),
    ).toContain("white-oak-grain");
  });

  it("finds a named finish and returns distinct base designs for broad searches", () => {
    expect(shortlistSurfaceMaterials("Ginkgo Leaf Imprint")[0]?.id).toBe(
      "ginkgo-leaf-imprint",
    );
    expect(
      shortlistSurfaceMaterials("Weathered Ginkgo Leaf Imprint")[0]?.id,
    ).toBe("ginkgo-leaf-imprint-weathered");
    expect(
      shortlistSurfaceMaterials("Use ginkgo-leaf-imprint botanical relief.")[0]
        ?.id,
    ).toBe("ginkgo-leaf-imprint");
    const candidates = shortlistSurfaceMaterials("tile");
    const bases = candidates.map(({ id }) => {
      const material = surfaceMaterials.find((entry) => entry.id === id)!;
      return ("pattern" in material ? material.pattern : undefined) ?? id;
    });
    expect(bases).toHaveLength(8);
    expect(new Set(bases).size).toBe(bases.length);
  });

  it("accepts a scoped index for the exact referenced materials and retains only immutable pilot entries on legacy worlds", () => {
    const pilot = findSurfaceMaterial("white-oak-grain")!;
    const expanded = findSurfaceMaterial("brushed-nickel-sheet")!;
    const index = makeSurfaceMaterialIndex([expanded, pilot])!;
    const ids = [expanded.id, pilot.id];
    expect([...readWorldSurfaceMaterials(index, ids).keys()]).toEqual(ids);
    expect(
      readWorldSurfaceMaterials(undefined, [pilot.id]).get(pilot.id),
    ).toMatchObject({ sha256: pilot.sha256, bytes: pilot.bytes });
    expect(() => readWorldSurfaceMaterials(undefined, [expanded.id])).toThrow(
      "missing its surface material index",
    );
    expect(() => readWorldSurfaceMaterials(index, [expanded.id])).toThrow(
      /invalid/,
    );
    expect(() =>
      readWorldSurfaceMaterials(
        { ...index, materials: [index.materials[0], index.materials[0]] },
        ids,
      ),
    ).toThrow(/does not match/);
    const altered = {
      ...index,
      materials: [
        index.materials[0],
        { ...index.materials[1], bytes: pilot.bytes + 1 },
      ],
    };
    expect(() => readWorldSurfaceMaterials(altered, ids)).toThrow(
      /does not match/,
    );
    const oversized = {
      ...index,
      materials: [index.materials[0], { ...index.materials[1], size: 1024 }],
    };
    expect(() => readWorldSurfaceMaterials(oversized, ids)).toThrow(/invalid/);
  });

  it("assigns, saves, and clears surfaces while preserving original geometry and color", () => {
    let project = blankProject();
    let cursor: Cursor = { runId: "texture-run", sequence: 0, seen: new Set() };
    function apply(command: Command) {
      const result = applyOperation(
        project,
        {
          version: 1,
          projectId: project.id,
          runId: cursor.runId,
          operationId: `op-${cursor.sequence + 1}`,
          sequence: cursor.sequence + 1,
          baseRevision: project.revision,
          command,
        },
        cursor,
      );
      project = result.project;
      cursor = result.cursor;
    }
    apply({
      type: "reserve_entity",
      entity: {
        id: "table",
        label: "Table",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        stage: "seed",
        color: "#cc9922",
      },
    });
    apply({
      type: "set_geometry",
      id: "table",
      geometry: { kind: "platform", detail: "refined" },
    });
    const original = project.entities[0];
    const surface = { id: "white-oak-grain", repeatMeters: 0.6 };
    apply({ type: "set_surface", id: "table", surface });
    const persisted = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    expect(persisted.entities[0]).toEqual({ ...original, surface });
    expect(
      referencedSurfaceMaterials(persisted.entities).map(({ id }) => id),
    ).toEqual([surface.id]);
    apply({ type: "set_surface", id: "table", surface: null });
    expect(project.entities[0]).toEqual(original);
    apply({
      type: "set_geometry",
      id: "table",
      geometry: {
        kind: "asset",
        assetId: "kenney.nature.canoe",
        detail: "refined",
      },
    });
    expect(() => apply({ type: "set_surface", id: "table", surface })).toThrow(
      "original",
    );
    expect(
      projectSchema.safeParse({
        ...project,
        entities: [{ ...project.entities[0], surface }],
      }).success,
    ).toBe(false);
  });

  it("projects one UV per triangle vertex and retains authored bounds", () => {
    const box = new BoxGeometry(1, 2, 3);
    box.setAttribute(GENERATED_SURFACE_ATTRIBUTE, box.getAttribute("uv"));
    box.computeBoundingBox();
    const projected = prepareSurfaceMaterialGeometry(box.clone(), 0.5);
    projected.computeBoundingBox();
    const uv = projected.getAttribute("uv");
    expect(projected.index).toBeNull();
    expect(projected.boundingBox).toEqual(box.boundingBox);
    expect(uv.count).toBe(36);
    expect(Math.max(...uv.array)).toBe(3);
    expect(Math.min(...uv.array)).toBe(-3);
    expect(projected.getAttribute(GENERATED_SURFACE_ATTRIBUTE)).toBeUndefined();
    expect(
      Array.from(projected.getAttribute("formationColor").array).every(
        (value) => value === 1,
      ),
    ).toBe(true);
    projected.dispose();
    box.dispose();
  });
});
