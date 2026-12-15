import { beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  addFormationSource,
  captureFormationSnapshot,
} from "../src/lib/geometry";
import { restartFormationInPlace } from "../src/lib/formation-morph";
import {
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
  formationRecipeIdentity,
  formationRecipeShape,
} from "../src/lib/formation-completion";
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
    expect(formationRecipeShape(formationRecipeIdentity(after))).toBe(
      formationRecipeShape(formationRecipeIdentity(before)),
    );
    const taller = lamp("#d77fa1", undefined, 2);
    expect(formationRecipeShape(formationRecipeIdentity(taller))).not.toBe(
      formationRecipeShape(formationRecipeIdentity(before)),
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
