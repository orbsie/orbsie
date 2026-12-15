import { beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  addFormationSource,
  captureFormationSnapshot,
} from "../src/lib/geometry";
import {
  formationAttributeFinite,
  noteFormationAttributeFinite,
  restartFormationInPlace,
} from "../src/lib/formation-morph";
import {
  cachedProceduralGeometrySource,
  clearProceduralGeometryCache,
  instantiateProceduralGeometry,
  instantiateProceduralParticles,
  proceduralAppearance,
  proceduralGeometryCacheStats,
  proceduralGeometrySource,
  proceduralRecipeKey,
  recolorProceduralInstance,
} from "../src/lib/procedural-geometry-cache";
import {
  completedFormationShape,
  formationRecipeIdentity,
  formationRecipeShape,
} from "../src/lib/formation-completion";
import {
  formationRecolorSource,
  type FormationRecolorBuild,
  type FormationRecolorTarget,
} from "../src/lib/formation-recolor";
import {
  holdFormationBuffers,
  releaseFormationBuffers,
} from "../src/lib/formation-shared-buffers";
import {
  formationPointBudget,
  formationWorldArea,
} from "../src/lib/formation-particles";
import {
  selectFormationResidencyPresentation,
  type FormationResidencyPresentationCandidate,
} from "../src/lib/formation-residency-presentation";
import { entitySchema, type Entity } from "../src/lib/protocol";

function lamp(color: string, tint?: string, height = 1.4): Entity {
  return entitySchema.parse({
    id: "lamp",
    label: "Lamp",
    position: [0, 0, 0],
    color,
    stage: "ready",
    geometry: {
      kind: "custom",
      detail: "refined",
      ...(tint && { tint }),
      parts: [
        {
          shape: "cylinder",
          position: [0, height / 2, 0],
          scale: [0.2, height, 0.2],
          rotation: [0, 0, 0],
          color: "#5a5f6b",
        },
        {
          shape: "sphere",
          position: [0, height, 0],
          scale: [0.5, 0.5, 0.5],
          rotation: [0, 0, 0],
          color: "#ffe9a8",
        },
      ],
    },
  });
}

/** What set_material does to an entity (src/lib/protocol.ts). */
function recolored(entity: Entity, color: string): Entity {
  return {
    ...entity,
    color,
    geometry: entity.geometry && { ...entity.geometry, tint: color },
  } as Entity;
}

function values(geometry: THREE.BufferGeometry, name: string) {
  return Array.from(geometry.getAttribute(name).array as Float32Array);
}

/** A shape on screen: its geometry and particles, morphing from a seed. */
function shown(entity: Entity, maxPoints: number) {
  const source = proceduralGeometrySource(entity.geometry);
  const appearance = proceduralAppearance(entity.geometry, entity.color);
  const geometry = instantiateProceduralGeometry(source, appearance);
  const particles = instantiateProceduralParticles(
    source,
    appearance,
    maxPoints,
  );
  addFormationSource(particles);
  addFormationSource(geometry);
  return { source, geometry, particles };
}

beforeEach(() => clearProceduralGeometryCache());

describe("restarting a formation's morph in place", () => {
  function morphing() {
    const entity = lamp("#d77fa1");
    const target = shown(entity, 256);
    // A morph part way from one colour to the next.
    const next = instantiateProceduralGeometry(
      target.source,
      proceduralAppearance(entity.geometry, "#2468bd"),
    );
    addFormationSource(next, captureFormationSnapshot(target.geometry, 0.35));
    return next;
  }

  it.each([0, 0.2, 0.5, 0.91, 1, 1.3, -0.4, Number.NaN])(
    "matches a snapshot and a new morph source at progress %s",
    (progress) => {
      const inPlace = morphing();
      const rebuilt = inPlace.clone();
      const from = inPlace.getAttribute("aFrom");
      const fromColor = inPlace.getAttribute("aFromColor");

      restartFormationInPlace(inPlace, progress);
      addFormationSource(rebuilt, captureFormationSnapshot(rebuilt, progress));

      expect(values(inPlace, "aFrom")).toEqual(values(rebuilt, "aFrom"));
      expect(values(inPlace, "aFromColor")).toEqual(
        values(rebuilt, "aFromColor"),
      );
      // Nothing was allocated: the same attributes hold the new source.
      expect(inPlace.getAttribute("aFrom")).toBe(from);
      expect(inPlace.getAttribute("aFromColor")).toBe(fromColor);
    },
  );

  it("uploads only the morph sources that changed", () => {
    const geometry = morphing();
    restartFormationInPlace(geometry, 1);
    const from = geometry.getAttribute("aFrom") as THREE.BufferAttribute;
    const fromColor = geometry.getAttribute(
      "aFromColor",
    ) as THREE.BufferAttribute;
    const versions = [from.version, fromColor.version];
    // A finished shape restarted again draws what it drew: nothing changes.
    restartFormationInPlace(geometry, 1);
    restartFormationInPlace(geometry, 0);
    expect([from.version, fromColor.version]).toEqual(versions);
  });

  it("skips comparing a settled source with its unchanged target again", () => {
    const geometry = morphing();
    restartFormationInPlace(geometry, 1);
    const from = geometry.getAttribute("aFrom") as THREE.BufferAttribute;
    const position = geometry.getAttribute("position") as THREE.BufferAttribute;
    // A value changed without an upload is not compared again...
    (position.array as Float32Array)[0] += 1;
    restartFormationInPlace(geometry, 1);
    expect(values(geometry, "aFrom")[0]).not.toBe(
      values(geometry, "position")[0],
    );
    // ...until the target is uploaded: then the source follows it.
    position.needsUpdate = true;
    restartFormationInPlace(geometry, 1);
    expect(values(geometry, "aFrom")).toEqual(values(geometry, "position"));
    expect(geometry.getAttribute("aFrom")).toBe(from);
  });

  it("scans an attribute for non-finite values once per version, or not after a note", () => {
    const geometry = morphing();
    const color = geometry.getAttribute("color") as THREE.BufferAttribute;
    expect(formationAttributeFinite(color)).toBe(true);
    (color.array as Float32Array)[1] = Number.NaN;
    // Unchanged version: the earlier answer stands.
    expect(formationAttributeFinite(color)).toBe(true);
    color.needsUpdate = true;
    expect(formationAttributeFinite(color)).toBe(false);
    (color.array as Float32Array)[1] = 0.5;
    color.needsUpdate = true;
    noteFormationAttributeFinite(color);
    expect(formationAttributeFinite(color)).toBe(true);
  });

  it("replaces non-finite morph sources as a snapshot would", () => {
    const inPlace = morphing();
    (inPlace.getAttribute("aFrom").array as Float32Array)[4] = Number.NaN;
    (inPlace.getAttribute("aFromColor").array as Float32Array)[2] =
      Number.POSITIVE_INFINITY;
    const rebuilt = inPlace.clone();

    restartFormationInPlace(inPlace, 0.5);
    addFormationSource(rebuilt, captureFormationSnapshot(rebuilt, 0.5));

    expect(values(inPlace, "aFrom")).toEqual(values(rebuilt, "aFrom"));
    expect(values(inPlace, "aFromColor")).toEqual(
      values(rebuilt, "aFromColor"),
    );
    expect(values(inPlace, "aFrom").every(Number.isFinite)).toBe(true);
  });
});

describe("deciding to recolor the shape on screen in place", () => {
  const maxPoints = (entity: Entity) =>
    formationPointBudget(
      formationWorldArea(
        proceduralGeometrySource(entity.geometry).area,
        entity.scale,
      ),
    );
  function displayed(
    entity: Entity,
    overrides?: Partial<FormationRecolorBuild>,
  ) {
    return {
      procedural: {
        source: new WeakRef(proceduralGeometrySource(entity.geometry)),
        maxPoints: maxPoints(entity),
        ...overrides,
      },
      disposed: false,
    };
  }
  const target = (
    entity: Entity,
    overrides?: Partial<FormationRecolorTarget>,
  ): FormationRecolorTarget => ({
    geometry: entity.geometry,
    scale: entity.scale,
    surfaced: false,
    ...overrides,
  });

  it("recolors a live procedural shape whose new recipe changes only colour", () => {
    const before = lamp("#d77fa1");
    const after = recolored(before, "#2468bd");
    expect(formationRecolorSource(displayed(before), target(after))).toBe(
      proceduralGeometrySource(before.geometry),
    );
    // The same colour again (an equal recipe in a new object) too.
    expect(
      formationRecolorSource(displayed(before), target(lamp("#d77fa1"))),
    ).toBe(proceduralGeometrySource(before.geometry));
  });

  it("prepares a new shape for every other change", () => {
    const before = lamp("#d77fa1");
    const after = recolored(before, "#2468bd");
    const shown = displayed(before);
    const cases: [string, ReturnType<typeof formationRecolorSource>][] = [
      [
        "no procedural build",
        formationRecolorSource({ disposed: false }, target(after)),
      ],
      [
        "a released resource",
        formationRecolorSource({ ...shown, disposed: true }, target(after)),
      ],
      [
        "surface maps",
        formationRecolorSource(shown, target(after, { surfaced: true })),
      ],
      [
        "a model",
        formationRecolorSource(
          shown,
          target(after, {
            geometry: {
              kind: "asset",
              assetId: "tree-oak",
            } as Entity["geometry"],
          }),
        ),
      ],
      [
        "a generated model",
        formationRecolorSource(
          shown,
          target(after, {
            geometry: { kind: "generated" } as unknown as Entity["geometry"],
          }),
        ),
      ],
      [
        "another shape",
        formationRecolorSource(shown, target(lamp("#2468bd", undefined, 2))),
      ],
      // Grown past the sampled particle budget.
      [
        "another particle budget",
        formationRecolorSource(shown, target(after, { scale: [9, 9, 9] })),
      ],
      [
        "a build the cache dropped",
        formationRecolorSource(shown, target(after), () => undefined),
      ],
      [
        "a build replaced in the cache",
        formationRecolorSource(shown, target(after), (key) => ({
          ...cachedProceduralGeometrySource(key)!,
        })),
      ],
      [
        "a build already collected",
        formationRecolorSource(
          displayed(before, {
            source: { deref: () => undefined } as unknown as WeakRef<never>,
          }),
          target(after),
        ),
      ],
    ];
    expect(
      cases.filter(([, source]) => source !== undefined).map(([name]) => name),
    ).toEqual([]);
    // The shape on screen is still eligible, so each case was the refusal.
    expect(formationRecolorSource(shown, target(after))).toBeDefined();
  });

  it("refuses a build once the cache has evicted it", () => {
    const before = lamp("#d77fa1");
    const shown = displayed(before);
    clearProceduralGeometryCache();
    expect(
      formationRecolorSource(shown, target(recolored(before, "#2468bd"))),
    ).toBeUndefined();
  });
});

describe("a completed shape across colour changes", () => {
  const current = { recipeIdentity: "lamp:blue", shape: "lamp" };

  it("is the current recipe's shape when that recipe completed", () => {
    expect(
      completedFormationShape("lamp:blue", current, undefined, undefined),
    ).toBe("lamp");
  });

  it("is the shape the last committed recipe completed, while only its colour changed", () => {
    expect(
      completedFormationShape(
        "lamp:pink",
        current,
        { recipeIdentity: "lamp:pink", shape: "lamp" },
        undefined,
      ),
    ).toBe("lamp");
    expect(
      completedFormationShape(
        "tall-lamp:pink",
        current,
        { recipeIdentity: "tall-lamp:pink", shape: "tall-lamp" },
        undefined,
      ),
    ).toBeUndefined();
  });

  it("carries a shape completed before over later colour changes, and drops it for a new shape", () => {
    expect(completedFormationShape(undefined, current, undefined, "lamp")).toBe(
      "lamp",
    );
    expect(
      completedFormationShape(undefined, current, undefined, "tall-lamp"),
    ).toBeUndefined();
    expect(
      completedFormationShape(undefined, current, undefined, undefined),
    ).toBeUndefined();
  });
});

describe("buffers shared by a recolored successor", () => {
  it("are freed once, by the last of their holders, in either order", () => {
    for (const order of [
      ["predecessor", "successor"],
      ["successor", "predecessor"],
    ]) {
      const shared = holdFormationBuffers();
      expect(holdFormationBuffers(shared)).toBe(shared);
      expect(order.map(() => releaseFormationBuffers(shared))).toEqual([
        false,
        true,
      ]);
      // A stray extra release never frees them again.
      expect(releaseFormationBuffers(shared)).toBe(false);
    }
  });
});

describe("a material-only change", () => {
  it("keeps the shape: same build, same shape identity, new recipe identity", () => {
    const before = lamp("#d77fa1");
    const after = recolored(before, "#2468bd");
    expect(proceduralRecipeKey(after.geometry)).toBe(
      proceduralRecipeKey(before.geometry),
    );
    expect(proceduralGeometrySource(after.geometry)).toBe(
      proceduralGeometrySource(before.geometry),
    );
    expect(formationRecipeIdentity(after)).not.toBe(
      formationRecipeIdentity(before),
    );
    expect(formationRecipeShape(after)).toBe(formationRecipeShape(before));
    const taller = lamp("#d77fa1", undefined, 2);
    expect(formationRecipeShape(taller)).not.toBe(formationRecipeShape(before));
    // A surface is part of the shape.
    expect(
      formationRecipeShape({ ...before, surface: { kind: "x" } } as never),
    ).not.toBe(formationRecipeShape(before));
  });

  it("keeps a short shape key, however large the recipe", () => {
    const big = lamp("#d77fa1");
    const parts = Array.from({ length: 32 }, (_, index) => ({
      shape: "box",
      position: [index * 0.1, 0, 0],
      scale: [0.1, 0.1, 0.1],
      rotation: [0, 0, 0],
      color: "#5a5f6b",
    }));
    const recipe = { ...big, geometry: { ...big.geometry!, parts } } as Entity;
    expect(formationRecipeIdentity(recipe).length).toBeGreaterThan(2000);
    expect(formationRecipeShape(recipe).length).toBeLessThan(24);
    expect(formationRecipeShape(recipe)).toBe(
      formationRecipeShape(recolored(recipe, "#2468bd")),
    );
    // An equal recipe in new objects has the same shape key.
    expect(formationRecipeShape(structuredClone(recipe))).toBe(
      formationRecipeShape(recipe),
    );
  });

  it("recolors the shape on screen in place, exactly as a rebuilt copy would look and morph", () => {
    const before = lamp("#d77fa1");
    const after = recolored(before, "#2468bd");
    const maxPoints = 256;
    const { source, geometry, particles } = shown(before, maxPoints);
    const progress = 0.4;
    const shownGeometry = geometry.clone();
    const shownParticles = particles.clone();
    const positions = geometry.getAttribute("position");
    const positionValues = values(geometry, "position");
    const stats = proceduralGeometryCacheStats();
    const clone = vi.spyOn(THREE.BufferGeometry.prototype, "clone");
    const beforeWrite = vi.fn(() => {
      restartFormationInPlace(particles, progress);
      restartFormationInPlace(geometry, progress);
    });

    expect(
      recolorProceduralInstance(
        { geometry, particles },
        source,
        proceduralAppearance(after.geometry, after.color),
        maxPoints,
        beforeWrite,
      ),
    ).toBe(true);

    // Nothing was built, sampled or copied.
    expect(beforeWrite).toHaveBeenCalledTimes(1);
    expect(clone).not.toHaveBeenCalled();
    clone.mockRestore();
    expect(proceduralGeometryCacheStats()).toEqual(stats);
    expect(geometry.getAttribute("position")).toBe(positions);
    expect(values(geometry, "position")).toEqual(positionValues);

    // What preparing the new recipe and restarting from the shown shape
    // would have produced.
    const appearance = proceduralAppearance(after.geometry, after.color);
    const rebuiltGeometry = instantiateProceduralGeometry(source, appearance);
    const rebuiltParticles = instantiateProceduralParticles(
      source,
      appearance,
      maxPoints,
    );
    addFormationSource(
      rebuiltParticles,
      captureFormationSnapshot(shownParticles, progress),
    );
    addFormationSource(
      rebuiltGeometry,
      captureFormationSnapshot(shownGeometry, progress),
    );
    for (const name of ["color", "aFrom", "aFromColor"]) {
      expect(values(geometry, name)).toEqual(values(rebuiltGeometry, name));
      expect(values(particles, name)).toEqual(values(rebuiltParticles, name));
    }
    expect(values(geometry, "color")).not.toEqual(
      values(shownGeometry, "color"),
    );
  });

  it("refuses, untouched, an instance from another build", () => {
    const before = lamp("#d77fa1");
    const { source, geometry, particles } = shown(before, 256);
    const colors = values(geometry, "color");
    const beforeWrite = vi.fn();
    expect(
      recolorProceduralInstance(
        { geometry, particles },
        source,
        proceduralAppearance(before.geometry, "#2468bd"),
        // Particles sampled for another budget.
        1024,
        beforeWrite,
      ),
    ).toBe(false);
    expect(beforeWrite).not.toHaveBeenCalled();
    expect(values(geometry, "color")).toEqual(colors);
  });

  it("leaves a completed shape eligible for a proxy box, which shows the new colour", () => {
    const candidate = (
      id: string,
      x: number,
      shape: string,
    ): FormationResidencyPresentationCandidate => ({
      id,
      stage: "ready",
      recipeIdentity: `recipe:${id}:new`,
      completedRecipeIdentity: `recipe:${id}:old`,
      shapeIdentity: shape,
      completedShapeIdentity: "shape",
      worldCenter: [x, 0, 0],
    });
    const candidates = [
      ...Array.from({ length: 60 }, (_, index) =>
        candidate(
          `recolored-${String(index).padStart(2, "0")}`,
          index,
          "shape",
        ),
      ),
      candidate("reshaped", 500, "taller"),
    ];
    const result = selectFormationResidencyPresentation({
      candidates,
      focus: [0, 0, 0],
      visibleIds: new Set(candidates.map(({ id }) => id)),
      enabled: true,
    });
    expect(result.residentIds.size).toBe(48);
    expect(result.proxyIds.size).toBe(12);
    expect(result.proxyIds.has("recolored-59")).toBe(true);
    // A new shape forms in a full formation.
    expect(result.fullFormationIds.has("reshaped")).toBe(true);
    expect(result.proxyIds.has("reshaped")).toBe(false);
  });
});
