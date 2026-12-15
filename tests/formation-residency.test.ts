import { describe, expect, it } from "vitest";
import {
  COARSE_POINTER_FORMATION_RESIDENT_CEILING,
  DEFAULT_FORMATION_RESIDENT_CAP,
  DESKTOP_FORMATION_RESIDENT_CEILING,
  FORMATION_PROMINENT_PROJECTED_PX,
  formationProjectedSizePx,
  formationResidentCeiling,
  selectFormationResidents,
  type FormationResidencyCandidate,
} from "../src/lib/formation-residency";

const ready = (
  id: string,
  worldCenter: readonly [number, number, number] | undefined,
): FormationResidencyCandidate => ({ id, stage: "ready", worldCenter });

describe("ready formation residency", () => {
  it("bounds 160 ready entities and orders equal-distance ties deterministically", () => {
    const candidates = Array.from({ length: 160 }, (_, index) =>
      ready(`entity-${String(index).padStart(3, "0")}`, [0, 0, 0]),
    );
    const reverse = [...candidates].reverse();
    const options = {
      focus: [0, 0, 0] as const,
      radius: 10,
      maxResidents: DEFAULT_FORMATION_RESIDENT_CAP,
    };
    const first = selectFormationResidents({ ...options, candidates });
    const second = selectFormationResidents({
      ...options,
      candidates: reverse,
    });

    expect(first.residentCount).toBe(48);
    expect(first.readyCount).toBe(160);
    expect(first.placeholderCount).toBe(112);
    expect([...first.residentIds]).toEqual([...second.residentIds]);
    expect([...first.reasonById.keys()]).toEqual(
      [...first.reasonById.keys()].toSorted(),
    );
    expect([...first.residentIds].slice(0, 3)).toEqual([
      "entity-000",
      "entity-001",
      "entity-002",
    ]);
  });

  it("moves residency with world focus and restores previous areas on revisit", () => {
    const candidates = [
      ready("west", [-1000, 0, 0]),
      ready("east", [1000, 0, 0]),
    ];
    const west = selectFormationResidents({
      candidates,
      focus: [-1000, 0, 0],
      radius: 20,
      maxResidents: 1,
    });
    const east = selectFormationResidents({
      candidates,
      focus: [1000, 0, 0],
      radius: 20,
      maxResidents: 1,
      previousResidentIds: west.residentIds,
    });
    const revisitWest = selectFormationResidents({
      candidates,
      focus: [-1000, 0, 0],
      radius: 20,
      maxResidents: 1,
      previousResidentIds: east.residentIds,
    });

    expect([...west.residentIds]).toEqual(["west"]);
    expect([...east.residentIds]).toEqual(["east"]);
    expect([...revisitWest.residentIds]).toEqual(["west"]);
    expect(revisitWest.placeholderIds.has("east")).toBe(true);
  });

  it("prioritizes selected and visible candidates over closer background objects", () => {
    const result = selectFormationResidents({
      candidates: [
        ready("near", [1, 0, 0]),
        ready("visible", [500, 0, 0]),
        ready("selected", [-500, 0, 0]),
      ],
      focus: [0, 0, 0],
      visibleIds: new Set(["visible"]),
      selectedIds: new Set(["selected"]),
      maxResidents: 2,
      radius: 10,
    });

    expect([...result.residentIds]).toEqual(["selected", "visible"]);
    expect(result.reasonById.get("selected")).toBe("resident-selected");
    expect(result.reasonById.get("visible")).toBe("resident-visible");
    expect(result.reasonById.get("near")).toBe("placeholder-capacity");
  });

  it("keeps a previous resident through ranking jitter until a challenger is clearly closer", () => {
    const first = selectFormationResidents({
      candidates: [ready("old", [5, 0, 0]), ready("new", [4.9, 0, 0])],
      focus: [0, 0, 0],
      maxResidents: 1,
      radius: 10,
      hysteresisDistance: 1,
      previousResidentIds: new Set(["old"]),
    });
    const jitter = selectFormationResidents({
      candidates: [ready("old", [5, 0, 0]), ready("new", [4.1, 0, 0])],
      focus: [0, 0, 0],
      maxResidents: 1,
      radius: 10,
      hysteresisDistance: 1,
      previousResidentIds: first.residentIds,
    });
    const decisiveMove = selectFormationResidents({
      candidates: [ready("old", [5, 0, 0]), ready("new", [3.9, 0, 0])],
      focus: [0, 0, 0],
      maxResidents: 1,
      radius: 10,
      hysteresisDistance: 1,
      previousResidentIds: jitter.residentIds,
    });

    expect([...first.residentIds]).toEqual(["old"]);
    expect([...jitter.residentIds]).toEqual(["old"]);
    expect([...decisiveMove.residentIds]).toEqual(["new"]);
  });

  it("falls back to the origin for an invalid focus and placeholders invalid centers", () => {
    const invalidCenter = Object.freeze([Number.NaN, 0, 0]) as readonly [
      number,
      number,
      number,
    ];
    const options = {
      candidates: [ready("invalid", invalidCenter), ready("valid", [1, 0, 0])],
      focus: [Number.NaN, 0, 0] as unknown as readonly [number, number, number],
      selectedIds: new Set(["invalid"]),
      radius: 10,
      maxResidents: 1,
    };
    const result = selectFormationResidents(options);

    expect(result.focusValid).toBe(false);
    expect(result.invalidCenterCount).toBe(1);
    expect([...result.residentIds]).toEqual(["valid"]);
    expect(result.placeholderIds.has("invalid")).toBe(true);
    expect(result.reasonById.get("invalid")).toBe("placeholder-invalid-center");
    expect(options.candidates[0].worldCenter).toBe(invalidCenter);
  });

  it("keeps non-ready formations outside the ready residency budget", () => {
    const result = selectFormationResidents({
      candidates: [
        { id: "forming", stage: "coarse", worldCenter: [0, 0, 0] },
        ready("ready", [0, 0, 0]),
      ],
      focus: [0, 0, 0],
      selectedIds: new Set(["forming"]),
      maxResidents: 1,
      radius: 10,
    });

    expect(result.readyCount).toBe(1);
    expect([...result.residentIds]).toEqual(["ready"]);
    expect(result.placeholderIds.has("forming")).toBe(false);
    expect(result.reasonById.get("forming")).toBe("not-ready");
  });

  it("never boxes 60 visible, in-frame objects above the size threshold", () => {
    // A grove of 60 trees (2 m wide, 4 m tall) seen from 30 m at 800 px.
    const camera = [0, 12, 30] as const;
    const trees = Array.from({ length: 60 }, (_, index) => ({
      id: `tree-${String(index).padStart(2, "0")}`,
      center: [
        (index % 10) * 3 - 13.5,
        2,
        Math.floor(index / 10) * 3 - 7.5,
      ] as const,
      size: [2, 4, 2] as const,
    }));
    const prominentIds = new Set(
      trees
        .filter(
          (tree) =>
            formationProjectedSizePx(tree, camera, 43, 800) >=
            FORMATION_PROMINENT_PROJECTED_PX,
        )
        .map(({ id }) => id),
    );
    expect(prominentIds.size).toBe(60);
    const selection = selectFormationResidents({
      candidates: trees.map(({ id, center }) => ready(id, center)),
      focus: [0, 0, 0],
      visibleIds: new Set(trees.map(({ id }) => id)),
      prominentIds,
      hardMaxResidents: DESKTOP_FORMATION_RESIDENT_CEILING,
    });
    expect(selection.placeholderCount).toBe(0);
    expect(selection.residentCount).toBe(60);
    expect(selection.reasonById.get("tree-59")).toBe("resident-prominent");
  });

  it("keeps the soft cap for small or offscreen objects and stops at the hard ceiling", () => {
    const candidates = Array.from({ length: 160 }, (_, index) =>
      ready(`entity-${String(index).padStart(3, "0")}`, [index * 0.1, 0, 0]),
    );
    const visibleIds = new Set(candidates.slice(0, 120).map(({ id }) => id));
    const prominentIds = new Set(candidates.slice(0, 80).map(({ id }) => id));
    const coarse = selectFormationResidents({
      candidates,
      focus: [0, 0, 0],
      visibleIds,
      prominentIds,
      hardMaxResidents: COARSE_POINTER_FORMATION_RESIDENT_CEILING,
    });
    // Prominent objects fill the 64-object ceiling; small visible ones and
    // offscreen ones get no slot past the soft cap of 48.
    expect(coarse.residentCount).toBe(64);
    expect(coarse.residentIds.has("entity-063")).toBe(true);
    expect(coarse.reasonById.get("entity-064")).toBe("placeholder-capacity");
    expect(coarse.reasonById.get("entity-100")).toBe("placeholder-capacity");

    const softOnly = selectFormationResidents({
      candidates,
      focus: [0, 0, 0],
      visibleIds,
    });
    expect(softOnly.residentCount).toBe(DEFAULT_FORMATION_RESIDENT_CAP);
  });

  it("keeps visible collectibles and goals full however small they are on screen", () => {
    // 100 small visible trees fill the soft cap before three distant gems.
    const trees = Array.from({ length: 100 }, (_, index) =>
      ready(`tree-${String(index).padStart(3, "0")}`, [index * 0.1, 0, 0]),
    );
    const gems = ["gem-0", "gem-1", "gem-2"].map((id, index) =>
      ready(id, [40 + index, 0, 0]),
    );
    const candidates = [...trees, ...gems];
    const visibleIds = new Set(candidates.map(({ id }) => id));
    const plain = selectFormationResidents({
      candidates,
      focus: [0, 0, 0],
      visibleIds,
      hardMaxResidents: DESKTOP_FORMATION_RESIDENT_CEILING,
    });
    expect(plain.reasonById.get("gem-0")).toBe("placeholder-capacity");

    const emphasized = selectFormationResidents({
      candidates,
      focus: [0, 0, 0],
      visibleIds,
      preferredIds: new Set(["gem-0", "gem-1", "gem-2", "offscreen-goal"]),
      hardMaxResidents: DESKTOP_FORMATION_RESIDENT_CEILING,
    });
    for (const id of ["gem-0", "gem-1", "gem-2"])
      expect(emphasized.reasonById.get(id)).toBe("resident-prominent");
    // The soft cap still holds for the plain visible trees.
    expect(emphasized.residentCount).toBe(DEFAULT_FORMATION_RESIDENT_CAP);

    // An emphasized object off screen gets no priority.
    const hidden = selectFormationResidents({
      candidates,
      focus: [0, 0, 0],
      visibleIds: new Set(trees.map(({ id }) => id)),
      preferredIds: new Set(["gem-0"]),
      hardMaxResidents: DESKTOP_FORMATION_RESIDENT_CEILING,
    });
    expect(hidden.residentIds.has("gem-0")).toBe(false);
  });

  it("tiers the hard ceiling by pointer and memory", () => {
    expect(formationResidentCeiling({ coarsePointer: false })).toBe(96);
    expect(formationResidentCeiling({ coarsePointer: true })).toBe(64);
    expect(
      formationResidentCeiling({ coarsePointer: true, deviceMemory: 2 }),
    ).toBe(DEFAULT_FORMATION_RESIDENT_CAP);
    expect(
      formationResidentCeiling({ coarsePointer: false, deviceMemory: 8 }),
    ).toBe(96);
  });

  it("estimates projected size from the bounding sphere", () => {
    const box = { center: [0, 0, 0] as const, size: [0, 2, 0] as const };
    // A 1 m radius at 10 m with a 90 degree view fills a tenth of the height.
    expect(formationProjectedSizePx(box, [0, 0, 10], 90, 1000)).toBeCloseTo(
      100,
    );
    expect(formationProjectedSizePx(box, [0, 0, 0.5], 90, 1000)).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(formationProjectedSizePx(box, [0, 0, 10], 0, 1000)).toBe(0);
  });
});
