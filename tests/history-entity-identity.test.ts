import { beforeEach, expect, it, vi } from "vitest";
vi.mock("idb-keyval", () => {
  const values = new Map<string, unknown>();
  return {
    get: async (key: string) => structuredClone(values.get(key)),
    set: async (key: string, value: unknown) => {
      values.set(key, structuredClone(value));
    },
    update: async (key: string, fn: (value: unknown) => unknown) => {
      values.set(key, structuredClone(fn(values.get(key))));
    },
  };
});
import { useOrb } from "../src/lib/store";
import { blankProject, type Project } from "../src/lib/protocol";
import { fixtureEntities } from "../src/lib/fixtures";

beforeEach(() => {
  useOrb.setState({ readOnly: false, history: [], future: [] });
});

/** A world, and a copy of it (as a history snapshot holds) with one recolor. */
function worlds() {
  const before: Project = {
    ...blankProject(),
    revision: 1,
    entities: fixtureEntities(true),
  };
  const after: Project = structuredClone({ ...before, revision: 2 });
  const recolored = after.entities[1];
  after.entities[1] = {
    ...recolored,
    color: "#123456",
    ...(recolored.geometry && {
      geometry: { ...recolored.geometry, tint: "#123456" },
    }),
  } as Project["entities"][number];
  return { before, after };
}

it("keeps unchanged entities' objects through Undo and Redo", async () => {
  const { before, after } = worlds();
  expect(before.entities.length).toBeGreaterThan(3);
  await useOrb.getState().load(after);
  const shown = useOrb.getState().project.entities;
  useOrb.setState({ history: [before] });

  useOrb.getState().undo();
  const undone = useOrb.getState().project.entities;
  expect(undone.map(({ id }) => id)).toEqual(shown.map(({ id }) => id));
  undone.forEach((entity, index) => {
    if (index === 1) {
      // The change Undo reverses comes from the snapshot.
      expect(entity).not.toBe(shown[index]);
      expect(entity).toEqual(before.entities[1]);
    } else expect(entity).toBe(shown[index]);
  });

  useOrb.getState().redo();
  const redone = useOrb.getState().project.entities;
  redone.forEach((entity, index) => expect(entity).toBe(shown[index]));
  expect(redone[1].color).toBe("#123456");

  // Undo again after Redo: still only the recolored object changes.
  useOrb.getState().undo();
  const again = useOrb.getState().project.entities;
  again.forEach((entity, index) => {
    if (index === 1) expect(entity).toEqual(before.entities[1]);
    else expect(entity).toBe(shown[index]);
  });
});

it("restores a snapshot entity whose data differs in any field", async () => {
  const { before, after } = worlds();
  after.entities[2] = {
    ...after.entities[2],
    position: [9, 0, 9],
  };
  after.entities[3] = { ...after.entities[3], label: "Renamed" };
  await useOrb.getState().load(after);
  const shown = useOrb.getState().project.entities;
  useOrb.setState({ history: [before] });

  useOrb.getState().undo();
  const undone = useOrb.getState().project.entities;
  expect(undone).toEqual(before.entities);
  for (const index of [1, 2, 3]) expect(undone[index]).not.toBe(shown[index]);
  expect(undone[0]).toBe(shown[0]);
});

it("saves what Undo and Redo restore in the task after the click", async () => {
  const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));
  const { before, after } = worlds();
  await useOrb.getState().load(after);
  useOrb.setState({ history: [before] });
  // Earlier tests' steps have saved by now.
  await nextTask();
  const save = vi.spyOn(useOrb.getState(), "save");
  try {
    useOrb.getState().undo();
    // The click's own task only restores the world.
    expect(save).not.toHaveBeenCalled();
    await nextTask();
    expect(save).toHaveBeenCalledTimes(1);

    useOrb.getState().redo();
    expect(save).toHaveBeenCalledTimes(1);
    await nextTask();
    expect(save).toHaveBeenCalledTimes(2);
  } finally {
    save.mockRestore();
  }
});
