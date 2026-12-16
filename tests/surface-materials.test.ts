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

  it("prioritizes all named finishes over generic matches and keeps requested variants", () => {
    const candidates = shortlistSurfaceMaterials(
      "Add oak shelving, brass handles, dark walnut planks, and a band of Ginkgo Leaf Imprint beside the Weathered Ginkgo Leaf Imprint.",
    );
    expect(candidates.slice(0, 5).map(({ id }) => id)).toEqual([
      "dark-walnut-planks",
      "ginkgo-leaf-imprint",
      "ginkgo-leaf-imprint-weathered",
      "white-oak-grain",
      "satin-brass",
    ]);
    expect(
      new Set(shortlistSurfaceMaterials("").map(({ family }) => family)).size,
    ).toBe(8);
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
    const surface = {
      id: "white-oak-grain",
      repeatMeters: 0.6,
      projection: "xy",
    } as const;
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

  it("keeps a recolour and a whole finish together, alike across linked copies", () => {
    let project = blankProject();
    let sequence = 0;
    const apply = (command: Command) => {
      sequence++;
      project = applyOperation(
        project,
        {
          version: 1,
          projectId: project.id,
          runId: "tint-run",
          operationId: `op-${sequence}`,
          sequence,
          baseRevision: project.revision,
          command,
        },
        { runId: "tint-run", sequence: sequence - 1, seen: new Set() },
      ).project;
    };
    const find = (id: string) =>
      project.entities.find((entity) => entity.id === id)!;
    const make = (id: string, geometry: Command & { type: "set_geometry" }) => {
      apply({
        type: "reserve_entity",
        entity: {
          id,
          label: `Object ${id}`,
          position: [0, 0, 0],
          scale: [1, 1, 1],
          stage: "seed",
          color: "#b98d54",
        },
      });
      apply(geometry);
    };
    make("gate", {
      type: "set_geometry",
      id: "gate",
      geometry: { kind: "platform", detail: "refined" },
    });
    const brass = { id: "satin-brass", repeatMeters: 0.35 };
    apply({ type: "set_surface", id: "gate", surface: brass });
    apply({ type: "set_material", id: "gate", color: "#3b7bd8" });
    // Restating the finish ("make the brass gate blue") keeps the recolour,
    // so the drawn colour and the object's colour agree.
    apply({ type: "set_surface", id: "gate", surface: brass });
    expect(find("gate")).toMatchObject({ surface: brass, color: "#3b7bd8" });
    expect(find("gate").geometry?.tint).toBe("#3b7bd8");
    // A different finish leaves the recipe alone too.
    const oak = { id: "white-oak-grain", repeatMeters: 0.6 };
    apply({ type: "set_surface", id: "gate", surface: oak });
    expect(find("gate").geometry?.tint).toBe("#3b7bd8");
    apply({ type: "set_surface", id: "gate", surface: null });
    expect(find("gate").geometry?.tint).toBe("#3b7bd8");

    // Identical rocks end up alike whether or not one is a linked copy.
    for (const id of ["a", "b"])
      make(id, {
        type: "set_geometry",
        id,
        geometry: { kind: "rock", detail: "refined", tint: "#4f7a3a" },
      });
    apply({
      type: "duplicate_entity",
      sourceId: "b",
      id: "b2",
      label: "Object b2",
      position: [2, 0, 0],
      linked: true,
    } as Command);
    const slate = { id: "split-slate" };
    for (const id of ["a", "b", "b2"])
      apply({ type: "set_surface", id, surface: slate });
    const rocks = ["a", "b", "b2"].map(find);
    expect(rocks.map(({ geometry }) => geometry?.tint)).toEqual([
      "#4f7a3a",
      "#4f7a3a",
      "#4f7a3a",
    ]);
    expect(rocks.map(({ surface }) => surface)).toEqual([slate, slate, slate]);
    expect(() =>
      projectSchema.parse(JSON.parse(JSON.stringify(project))),
    ).not.toThrow();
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

  it("edits one named slot without remeshing or replacing another slot", () => {
    const project = projectSchema.parse({
      ...blankProject(),
      entities: [
        {
          id: "table",
          label: "Table",
          position: [0, 0, 0],
          stage: "ready",
          geometry: {
            kind: "generated",
            detail: "refined",
            job: {
              backend: "browser-manifold",
              recipe: {
                version: 1,
                revision: 0,
                output: "assembly",
                nodes: [
                  { id: "top", kind: "box", size: [3, 0.2, 2] },
                  {
                    id: "board",
                    kind: "material",
                    input: "top",
                    color: "#cb9562",
                  },
                  { id: "stand", kind: "box", size: [1, 1, 1] },
                  {
                    id: "base",
                    kind: "material",
                    input: "stand",
                    color: "#315849",
                  },
                  {
                    id: "assembly",
                    kind: "compose",
                    inputs: ["base", "board"],
                  },
                ],
              },
            },
          },
          surfaceSlots: [
            { slot: "base", surface: { id: "green-veined-marble" } },
          ],
        },
      ],
    });
    const cursor: Cursor = { runId: "slot-test", sequence: 0, seen: new Set() };
    const command = {
      type: "set_surface",
      id: "table",
      slot: "board",
      surface: { id: "white-oak-grain", repeatMeters: 0.7, projection: "xz" },
    } as const;
    const envelope = {
      version: 1,
      projectId: project.id,
      runId: cursor.runId,
      operationId: "set-slot",
      sequence: 1,
      baseRevision: project.revision,
      command,
    };
    const applied = applyOperation(project, envelope, cursor).project;
    expect(applied.entities[0].geometry).toBe(project.entities[0].geometry);
    expect(
      projectSchema.parse(JSON.parse(JSON.stringify(applied))).entities[0]
        .surfaceSlots,
    ).toEqual([
      project.entities[0].surfaceSlots![0],
      { slot: "board", surface: command.surface },
    ]);
    expect(
      referencedSurfaceMaterials(applied.entities).map(({ id }) => id),
    ).toEqual(["green-veined-marble", "white-oak-grain"]);
    expect(() =>
      applyOperation(
        project,
        { ...envelope, command: { ...command, slot: "top" } },
        cursor,
      ),
    ).toThrow("existing material node");
    const replaced = applyOperation(
      applied,
      {
        ...envelope,
        operationId: "replace-shape",
        baseRevision: applied.revision,
        sequence: 2,
        command: {
          type: "set_geometry",
          id: "table",
          geometry: { kind: "platform", detail: "refined" },
        },
      },
      { ...cursor, sequence: 1 },
    ).project;
    expect(replaced.entities[0].surfaceSlots).toBeUndefined();
  });
});
