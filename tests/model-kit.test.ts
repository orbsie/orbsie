import { createHash } from "node:crypto";
import Module from "manifold-3d";
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { BROWSER_MANIFOLD_KERNEL_VERSION } from "../src/lib/browser-modeling";
import { bakeBrowserModelGLB } from "../src/lib/browser-modeling-glb";
import { evaluateManifoldBrowserModelRecipe } from "../src/lib/browser-modeling-manifold";
import { isGameplayPlatform } from "../src/lib/gameplay";
import { decodeGeneratedGeometry } from "../src/lib/generated-geometry-core";
import { generatedMaterialSpans } from "../src/lib/generated-materials";
import { describeGeneratedModel } from "../src/lib/generated-models";
import {
  compileModelKit,
  modelKitSpecSchema,
  type ModelKitPart,
  type ModelKitSpec,
} from "../src/lib/model-kit";
import {
  applyOperation,
  blankProject,
  parseModelCommandForProcessing,
  projectSchema,
} from "../src/lib/protocol";
import {
  prepareAssignedSurfaceMaterialSpans,
  resolveSurfaceMaterialSpans,
} from "../src/lib/surface-material-uv";
import { referencedSurfaceMaterials } from "../src/lib/surface-materials";

const fixture: ModelKitSpec = {
  version: 1,
  id: "lock",
  style: "lantern-lock",
  dressing: "normal",
  landmarks: [
    { id: "tower", kind: "lockhouse", position: [-2, 0.25, 0] },
    { id: "arch", kind: "spillway-arch", position: [2, 0.25, 0], turn: 1 },
    { id: "valve", kind: "valve-beacon", position: [2, 0.25, 2], scale: 0.85 },
  ],
  dressingSites: [
    { id: "post", kind: "bollard", position: [-2, 0.25, -2] },
    { id: "marker", kind: "tile-marker", position: [2, 0.25, -2], turn: 3 },
    { id: "post-east", kind: "bollard", position: [2, 0.25, 3] },
    { id: "marker-west", kind: "tile-marker", position: [-2, 0.25, 2] },
    { id: "post-north", kind: "bollard", position: [2, 0.25, 4] },
  ],
  protectedAreas: [{ center: [0, 0], size: [1.5, 8], clearance: 0.15 }],
};

const hashOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const stableHash = (value: unknown) =>
  hashOf(new TextEncoder().encode(JSON.stringify(value)));

function projectApplier() {
  let project = blankProject();
  let cursor = { runId: "kit", sequence: 0, seen: new Set<string>() };
  return {
    get project() {
      return project;
    },
    apply(command: unknown) {
      const sequence = cursor.sequence + 1;
      ({ project, cursor } = applyOperation(
        project,
        {
          version: 1,
          projectId: project.id,
          runId: cursor.runId,
          sequence,
          operationId: `kit-${sequence}`,
          baseRevision: project.revision,
          command,
        },
        cursor,
      ));
    },
  };
}

let manifold: Awaited<ReturnType<typeof Module>>;
beforeAll(async () => {
  manifold = await Module();
  manifold.setup();
});

function bake(part: Pick<ModelKitPart, "recipe">) {
  const mesh = evaluateManifoldBrowserModelRecipe(part.recipe, manifold);
  const bytes = bakeBrowserModelGLB(mesh, { color: "#ffffff" });
  return { mesh, bytes, hash: hashOf(bytes) };
}

describe("model kits", () => {
  it("expands deterministically to existing editable entity and per-slot commands", () => {
    const normal = compileModelKit(fixture);
    expect(compileModelKit(structuredClone(fixture))).toEqual(normal);
    const reduced = compileModelKit({ ...fixture, dressing: "reduced" });

    expect(normal.parts.map(({ id }) => id)).toEqual([
      "lock-tower",
      "lock-arch",
      "lock-valve",
      "lock-post",
      "lock-marker",
      "lock-post-east",
      "lock-marker-west",
      "lock-post-north",
    ]);
    const retainedIds = [
      "lock-tower",
      "lock-arch",
      "lock-valve",
      "lock-post",
      "lock-post-north",
    ];
    expect(reduced.parts.map(({ id }) => id)).toEqual(retainedIds);
    expect(reduced.commands).toEqual(
      normal.commands.filter((command) =>
        retainedIds.includes(
          command.type === "reserve_entity" ? command.entity.id : command.id,
        ),
      ),
    );
    expect(normal.costs.entities).toBe(8);
    expect(reduced.costs.entities).toBe(5);
    expect(normal.costs.commands).toBe(36);
    expect(reduced.costs.commands).toBe(24);
    const state = projectApplier();
    for (const command of normal.commands) {
      state.apply(
        parseModelCommandForProcessing(command, false, true, state.project),
      );
    }
    const saved = projectSchema.parse(
      JSON.parse(JSON.stringify(state.project)),
    );
    expect(saved.entities).toHaveLength(normal.parts.length);
    for (const entity of saved.entities) {
      expect(entity).toMatchObject({
        assetPolicy: "new-only",
        stage: "ready",
        scale: [1, 1, 1],
        geometry: {
          kind: "generated",
          collision: "none",
          job: { backend: "browser-manifold" },
        },
      });
      expect(entity.behavior).toBeUndefined();
      expect(isGameplayPlatform(entity)).toBe(false);
    }
  });

  it("enforces spaces and budgets before emitting operations", () => {
    const [tower, arch] = fixture.landmarks;
    expect(() =>
      compileModelKit({
        ...fixture,
        landmarks: [tower, { ...arch, id: tower.id }],
      }),
    ).toThrow(/Duplicate model kit part ID/);
    expect(() =>
      compileModelKit({
        ...fixture,
        landmarks: [{ ...tower, position: [-1.37, 0, 0] }],
      }),
    ).toThrow(/protected area 1/);
    expect(() =>
      compileModelKit({
        ...fixture,
        landmarks: [tower, { ...arch, position: tower.position }],
      }),
    ).toThrow(/0.04 m of clearance/);

    // Rotate the wide axis of the arch into Z to fit the same site beside the path.
    const squeeze: ModelKitSpec = {
      ...fixture,
      landmarks: [{ ...arch, position: [1.25, 0.25, 0], turn: 1 }],
      dressingSites: [],
    };
    expect(compileModelKit(squeeze).parts[0].worldBounds.min[0]).toBeCloseTo(
      0.93,
    );
    expect(() =>
      compileModelKit({
        ...squeeze,
        landmarks: [{ ...squeeze.landmarks[0], turn: 0 }],
      }),
    ).toThrow(/protected area 1/);

    const crowded: ModelKitSpec = {
      ...fixture,
      landmarks: Array.from({ length: 6 }, (_, index) => ({
        id: `tower-${index}`,
        kind: "lockhouse",
        position: [-2, 0, index * 2],
      })),
      dressingSites: Array.from({ length: 12 }, (_, index) => ({
        id: `post-${index}`,
        kind: "bollard",
        position: [3, 0, index * 2],
      })),
    };
    expect(() => compileModelKit(crowded)).toThrow(/at most 14 objects/);
    expect(
      compileModelKit({ ...crowded, dressing: "reduced" }).parts,
    ).toHaveLength(9);
    expect(() =>
      compileModelKit({
        ...crowded,
        landmarks: crowded.landmarks.map((part) => ({
          ...part,
          kind: "valve-beacon",
        })),
        dressingSites: crowded
          .dressingSites!.slice(0, 8)
          .map((site) => ({ ...site, kind: "tile-marker" })),
      }),
    ).toThrow(/exceeds the recipe node or command budget/);

    expect(
      modelKitSpecSchema.safeParse({ ...fixture, executable: "return []" })
        .success,
    ).toBe(false);
    expect(
      modelKitSpecSchema.safeParse({ ...fixture, version: 2 }).success,
    ).toBe(false);
  });

  it.each(["lantern-lock", "sunbaked-relay"] as const)(
    "bakes grounded silhouettes and meter-scaled slot finishes for %s",
    async (style) => {
      const normal = compileModelKit({ ...fixture, style });
      const reduced = compileModelKit({
        ...fixture,
        style,
        dressing: "reduced",
      });
      const state = projectApplier();
      for (const command of normal.commands) state.apply(command);
      const kitCosts: {
        id: string;
        triangles: number;
        spans: number;
        bytes: number;
      }[] = [];
      for (const part of normal.parts) {
        const entity = state.project.entities.find(({ id }) => id === part.id)!;
        const { bytes, hash, mesh } = bake(part);
        const geometry = await decodeGeneratedGeometry(
          bytes,
          hash,
          20_000,
          2_000_000,
        );
        const surface = new MeshBasicMaterial({ side: DoubleSide });
        try {
          const spans = generatedMaterialSpans(geometry)!;
          const assigned = resolveSurfaceMaterialSpans(
            geometry,
            entity.surfaceSlots,
            undefined,
          )!;
          expect(
            [
              ...new Set(
                assigned.flatMap(({ surface }) =>
                  surface ? [surface.id] : [],
                ),
              ),
            ].sort(),
          ).toEqual(
            [
              ...new Set(entity.surfaceSlots!.map(({ surface }) => surface.id)),
            ].sort(),
          );
          prepareAssignedSurfaceMaterialSpans(geometry, assigned);

          const object = new Mesh(geometry, surface);
          const origin = new Vector3();
          const upward = new Vector3(0, 1, 0);
          // Probe the underside at each named contact with the actual baked triangles.
          for (const {
            position: [x, y, z],
          } of entity.anchors!) {
            origin.set(x, y - 1, z);
            const [contact] = new Raycaster(origin, upward).intersectObject(
              object,
            );
            expect(contact?.point.y).toBeCloseTo(0, 5);
          }
          object.position.fromArray(entity.position);
          object.rotation.set(...entity.rotation!);
          object.updateMatrixWorld();
          const vertices = geometry.getAttribute("position");
          const point = new Vector3();
          for (let index = 0; index < vertices.count; index++) {
            point
              .fromBufferAttribute(vertices, index)
              .applyMatrix4(object.matrixWorld);
            const values = point.toArray();
            for (const [axis, value] of values.entries()) {
              expect(value).toBeGreaterThanOrEqual(
                part.worldBounds.min[axis] - 1e-6,
              );
              expect(value).toBeLessThanOrEqual(
                part.worldBounds.max[axis] + 1e-6,
              );
            }
            expect(Math.abs(point.x)).toBeGreaterThan(0.9);
          }

          if (part.kind === "spillway-arch") {
            object.position.set(0, 0, 0);
            object.rotation.set(0, 0, 0);
            object.updateMatrixWorld();
            const forward = new Vector3(0, 0, 1);
            expect(
              new Raycaster(new Vector3(0, 0.85, -1), forward).intersectObject(
                object,
              ),
            ).toHaveLength(0);
            expect(
              new Raycaster(new Vector3(0.8, 0.5, -1), forward).intersectObject(
                object,
              ).length,
            ).toBeGreaterThan(0);
          }
          if (part.kind === "valve-beacon") {
            const centerHeight = 1.17 * 0.85;
            object.position.set(0, 0, 0);
            object.rotation.set(0, 0, 0);
            object.updateMatrixWorld();
            const forward = new Vector3(0, 0, 1);
            expect(
              new Raycaster(
                new Vector3(0.21, centerHeight + 0.21, -1),
                forward,
              ).intersectObject(object),
            ).toHaveLength(0);
            expect(
              new Raycaster(
                new Vector3(0, centerHeight, -1),
                forward,
              ).intersectObject(object).length,
            ).toBeGreaterThan(0);
          }
          if (part.kind === "lockhouse" || part.kind === "valve-beacon") {
            const masonry = assigned.find(({ name }) =>
              name?.endsWith("-masonry"),
            )!;
            const trim = assigned.find(
              ({ name }) =>
                name?.endsWith("spire-cap") || name?.endsWith("handwheel"),
            )!;
            expect(masonry.roughness).toBeGreaterThan(trim.roughness);
            expect(masonry.surface?.repeatMeters).toBe(0.65);
            expect(trim.surface?.repeatMeters).toBe(0.35);
            const uv = geometry.getAttribute("uv");
            // On a side face the box-mapped V coordinate is the local height / repeat.
            const sideFace = Array.from(
              { length: masonry.count },
              (_, i) => masonry.start + i,
            ).find(
              (i) =>
                vertices.getY(i) > 0.1 &&
                Math.abs(uv.getY(i) - vertices.getY(i) / 0.65) < 1e-5,
            );
            expect(sideFace).toBeDefined();
          }
          kitCosts.push({
            id: part.id,
            triangles: mesh.statistics.triangles,
            spans: spans.length,
            bytes: bytes.byteLength,
          });
        } finally {
          geometry.dispose();
          surface.dispose();
        }
      }

      const workload = (ids: Set<string>) =>
        kitCosts
          .filter(({ id }) => ids.has(id))
          .reduce(
            (cost, { triangles, spans, bytes }) => ({
              triangles: cost.triangles + triangles,
              spans: cost.spans + spans,
              bytes: cost.bytes + bytes,
            }),
            { triangles: 0, spans: 0, bytes: 0 },
          );

      const standard = workload(new Set(normal.parts.map(({ id }) => id)));
      const sparse = workload(new Set(reduced.parts.map(({ id }) => id)));
      expect(sparse.triangles).toBeLessThan(standard.triangles);
      expect(sparse.spans).toBeLessThan(standard.spans);
      expect(standard.triangles).toBeLessThanOrEqual(1800);
      expect(standard.spans).toBeLessThanOrEqual(14);
      expect(referencedSurfaceMaterials(state.project.entities)).toHaveLength(
        2,
      );
    },
  );

  it("rebakes only a patched landmark and preserves hashes for a surface-only edit", async () => {
    const compiled = compileModelKit(fixture);
    const state = projectApplier();
    const bakes = new Map(compiled.parts.map((part) => [part.id, bake(part)]));
    for (const command of compiled.commands) {
      const baked =
        command.type === "set_geometry" ? bakes.get(command.id)! : undefined;
      if (
        command.type === "set_geometry" &&
        command.geometry.kind === "generated" &&
        baked
      ) {
        const model = await describeGeneratedModel(baked.bytes, {
          source: "browser-manifold",
          kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
          bounds: baked.mesh.bounds,
        });
        state.apply({ ...command, geometry: { ...command.geometry, model } });
      } else state.apply(command);
    }
    const tower = compiled.parts[0];
    const unchanged = state.project.entities.slice(1).map(stableHash);
    const original = state.project.entities[0];
    const edited = parseModelCommandForProcessing(
      {
        type: "patch_model_recipe",
        id: tower.id,
        expectedRevision: 0,
        parameters: [{ id: "spire-profile", path: "profile.7.1", value: 2.5 }],
      },
      false,
      true,
      state.project,
      true,
    );
    if (
      edited.type !== "set_geometry" ||
      edited.geometry.kind !== "generated" ||
      !("backend" in edited.geometry.job) ||
      edited.geometry.job.backend !== "browser-manifold"
    )
      throw Error("Expected the canonical browser recipe geometry patch.");
    const revisedRecipe = edited.geometry.job.recipe;
    expect(revisedRecipe.revision).toBe(1);
    expect(revisedRecipe.nodes.map(({ id }) => id)).toEqual(
      tower.recipe.nodes.map(({ id }) => id),
    );
    const baked = bake({ recipe: revisedRecipe });
    const prior = bakes.get(tower.id)!;
    expect(baked.hash).not.toBe(prior.hash);
    expect(bake(tower).hash).toBe(prior.hash);
    expect(baked.mesh.bounds.min[1]).toBeCloseTo(0, 5);
    expect(baked.mesh.bounds.max[1]).toBeCloseTo(2.58, 5);
    const model = await describeGeneratedModel(baked.bytes, {
      source: "browser-manifold",
      kernelVersion: BROWSER_MANIFOLD_KERNEL_VERSION,
      bounds: baked.mesh.bounds,
    });
    state.apply({
      ...edited,
      geometry: { ...edited.geometry, job: edited.geometry.job, model },
    });
    expect(state.project.entities[0]).toMatchObject({
      id: original.id,
      position: original.position,
      anchors: original.anchors,
      surfaceSlots: original.surfaceSlots,
      assetPolicy: "new-only",
    });
    state.apply({
      type: "set_surface",
      id: tower.id,
      slot: "spire-cap",
      surface: { id: "satin-brass", repeatMeters: 0.35 },
    });
    expect(state.project.entities[0]).toMatchObject({
      geometry: { model: { sha256: baked.hash } },
    });
    expect(state.project.entities.slice(1).map(stableHash)).toEqual(unchanged);
    const relay = compileModelKit({ ...fixture, style: "sunbaked-relay" });
    const relayBake = bake(relay.parts[0]);
    expect(relayBake.hash).not.toBe(prior.hash);
    expect(relayBake.mesh.bounds).toEqual(prior.mesh.bounds);
    expect(relayBake.mesh.vertices).toEqual(prior.mesh.vertices);
  });
});
