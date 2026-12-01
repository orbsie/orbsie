type Entity = { id: string; label?: string };
type Change = "reservation" | "geometry" | "edit";
type Appearance = "seed" | "forming" | "ready";

type ExpectedDraw = {
  entity: Entity;
  revision: number;
  change: Change;
  appearance?: Appearance;
};

export type AuthoringDraw = Omit<ExpectedDraw, "appearance"> & {
  appearance: Appearance;
};

let active: ReturnType<typeof authoringDrawTracker> | undefined;

function authoringDrawTracker(
  projectId: string,
  onDraw: (draw: AuthoringDraw) => void,
) {
  // Operations preserve unchanged entity references. A label or position can
  // match across revisions, so neither an ID nor those values identify a draw.
  const pending = new Map<string, ExpectedDraw>();
  return {
    projectId,
    isPending(entity: Entity) {
      return pending.get(entity.id)?.entity === entity;
    },
    expect(entity: Entity, revision: number, change: Change) {
      pending.set(entity.id, { entity, revision, change });
    },
    forget(entityId: string) {
      pending.delete(entityId);
    },
    report(entity: Entity, appearance: Appearance) {
      const expected = pending.get(entity.id);
      if (
        expected?.entity !== entity ||
        (expected.change === "reservation") !== (appearance === "seed") ||
        expected.appearance === appearance
      )
        return;
      expected.appearance = appearance;
      if (appearance !== "forming" || expected.change !== "geometry")
        pending.delete(entity.id);
      const draw = { ...expected, appearance };
      // Do not update React state from a renderer callback. Discard callbacks
      // scheduled just before Stop, navigation or a replacement run.
      const tracker = active;
      queueMicrotask(() => {
        if (active === tracker) onDraw(draw);
      });
    },
  };
}

export function beginAuthoringDraws(
  projectId: string,
  onDraw: (draw: AuthoringDraw) => void,
) {
  const tracker = authoringDrawTracker(projectId, onDraw);
  active = tracker;
  return {
    expect: tracker.expect,
    forget: tracker.forget,
    clear() {
      if (active === tracker) active = undefined;
    },
  };
}

export function hasPendingAuthoringDraw(projectId: string, entity: Entity) {
  return active?.projectId === projectId && active.isPending(entity);
}

export function reportAuthoringDraw(
  projectId: string,
  entity: Entity,
  appearance: Appearance,
) {
  if (active?.projectId === projectId) active.report(entity, appearance);
}
