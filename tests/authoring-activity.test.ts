import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTHORING_ACTIVITY_LIMIT,
  AUTHORING_ACTIVITY_INTERVAL_MS,
  appendAuthoringActivity,
  authoringActivityEntity,
  authoringEntityLabel,
  coalesceAuthoringActivity,
  createAuthoringActivityThrottle,
  latestAuthoringActivity,
  withAuthoringActivityEntity,
  type AuthoringActivity,
  type AuthoringActivityDraft,
} from "../src/lib/authoring-activity";
import {
  authoringActivityCopy,
  authoringLabelNoun,
  isInitialAuthoringWait,
  parseAuthoringEntityUpdate,
  summarizeAuthoringUpdates,
} from "../src/lib/authoring-activity-summary";

function event(id: string): AuthoringActivity {
  return {
    id,
    runId: "run-1",
    projectId: "project-1",
    revision: 0,
    kind: "applied",
    message: id,
    at: Number(id.replace("event-", "")),
  };
}

describe("authoring activity", () => {
  afterEach(() => vi.useRealTimers());

  function draft(
    kind: AuthoringActivityDraft["kind"],
    message: string = kind,
  ): AuthoringActivityDraft {
    return {
      runId: "run-1",
      projectId: "project-1",
      revision: 0,
      kind,
      message,
    };
  }

  it("publishes the first update immediately and coalesces bursts", () => {
    vi.useFakeTimers();
    const published: AuthoringActivityDraft[] = [];
    const throttle = createAuthoringActivityThrottle((event) =>
      published.push(event),
    );

    throttle.publish(draft("waiting", "Waiting"));
    throttle.publish(draft("constructing", "Building one"));
    throttle.publish(draft("preparing", "Preparing two"));
    expect(published.map((event) => event.message)).toEqual(["Waiting"]);

    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS - 1);
    expect(published).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(published.map((event) => event.message)).toEqual([
      "Waiting",
      "Preparing two",
    ]);
  });

  it("keeps sustained intermediate updates two seconds apart", () => {
    vi.useFakeTimers();
    const published: AuthoringActivityDraft[] = [];
    const throttle = createAuthoringActivityThrottle((event) =>
      published.push(event),
    );

    throttle.publish(draft("waiting"));
    vi.advanceTimersByTime(500);
    throttle.publish(draft("constructing", "one"));
    vi.advanceTimersByTime(500);
    throttle.publish(draft("preparing", "two"));
    vi.advanceTimersByTime(500);
    throttle.publish(draft("applied", "three"));
    vi.advanceTimersByTime(500);
    expect(published.map((event) => event.message)).toEqual([
      "waiting",
      "three",
    ]);

    vi.advanceTimersByTime(500);
    throttle.publish(draft("applied", "four"));
    vi.advanceTimersByTime(1_499);
    expect(published.map((event) => event.message)).toEqual([
      "waiting",
      "three",
    ]);
    vi.advanceTimersByTime(1);
    expect(published.map((event) => event.message)).toEqual([
      "waiting",
      "three",
      "four",
    ]);
  });

  it("flushes terminal outcomes immediately and clears pending work", () => {
    vi.useFakeTimers();
    const published: AuthoringActivityDraft[] = [];
    const throttle = createAuthoringActivityThrottle((event) =>
      published.push(event),
    );

    throttle.publish(draft("waiting"));
    vi.advanceTimersByTime(100);
    throttle.publish(draft("preparing", "stale intermediate"));
    throttle.publish(draft("failed", "Failed"));
    expect(published.map((event) => event.message)).toEqual([
      "waiting",
      "Failed",
    ]);
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS);
    expect(published).toHaveLength(2);
  });

  it("drops a scheduled callback when a run is cleared", () => {
    vi.useFakeTimers();
    const published: AuthoringActivityDraft[] = [];
    const throttle = createAuthoringActivityThrottle((event) =>
      published.push(event),
    );

    throttle.publish(draft("waiting"));
    throttle.publish(draft("constructing"));
    throttle.clear();
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS);
    expect(published.map((event) => event.message)).toEqual(["waiting"]);
  });

  it("keeps a bounded ordered ledger and deduplicates callbacks", () => {
    let activity: AuthoringActivity[] = [];
    for (let i = 0; i < AUTHORING_ACTIVITY_LIMIT + 3; i++)
      activity = appendAuthoringActivity(activity, event(`event-${i}`));

    expect(activity).toHaveLength(AUTHORING_ACTIVITY_LIMIT);
    expect(activity[0].id).toBe("event-3");
    expect(latestAuthoringActivity(activity)?.id).toBe(
      `event-${AUTHORING_ACTIVITY_LIMIT + 2}`,
    );
    expect(appendAuthoringActivity(activity, event("event-4"))).toEqual(
      activity,
    );
  });

  it("requires a grounded entity in the same project at its applied revision or later", () => {
    const entity = { id: "lantern" };
    const project = { id: "project-1", revision: 2, entities: [entity] };
    const entry = { ...event("event-1"), revision: 2 };
    const targeted = withAuthoringActivityEntity(entry, entity);
    expect(targeted.entityId).toBe(entity.id);
    expect(authoringActivityEntity(targeted, project)).toBe(entity);
    expect(authoringActivityEntity(targeted, { ...project, revision: 3 })).toBe(
      entity,
    );
    expect(
      authoringActivityEntity(targeted, { ...project, revision: 1 }),
    ).toBeUndefined();
    expect(
      authoringActivityEntity(targeted, { ...project, id: "another-world" }),
    ).toBeUndefined();
    expect(
      authoringActivityEntity(targeted, {
        ...project,
        entities: [{ ...entity }],
      }),
    ).toBeUndefined();
    expect(authoringActivityEntity(entry, project)).toBeUndefined();
    expect(authoringActivityEntity({ ...targeted }, project)).toBeUndefined();
  });

  it("turns model labels into compact plain-language names", () => {
    expect(authoringEntityLabel("  lantern\n  \u0000\t\t")).toBe("lantern");
    expect(authoringEntityLabel(undefined)).toBe("new object");
    expect(authoringEntityLabel("x".repeat(60))).toBe(`${"x".repeat(48)}…`);
  });

  it("groups a window of object updates into one counted summary", () => {
    vi.useFakeTimers();
    const published: AuthoringActivityDraft[] = [];
    const throttle = createAuthoringActivityThrottle((event) =>
      published.push(event),
    );
    const update = (message: string, id: string) =>
      withAuthoringActivityEntity(draft("applied", message), { id });

    throttle.publish(draft("waiting", "Waiting for a response…"));
    for (let crystal = 1; crystal <= 5; crystal++) {
      throttle.publish(
        update(
          `Crystal ${crystal} is taking shape in the preview.`,
          `c${crystal}`,
        ),
      );
      throttle.publish(
        update(`Previewing the shape for Crystal ${crystal}.`, `c${crystal}`),
      );
    }
    throttle.publish(update("Previewing the shape for Friendly tree.", "t1"));
    throttle.publish(update("Previewing the shape for Little tree.", "t2"));
    throttle.publish(update("Previewing the shape for Quiet pond.", "pond"));
    // Nothing is published until the window ends, and then only one line.
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS - 1);
    expect(published).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(published.map((event) => event.message)).toEqual([
      "Waiting for a response…",
      "Shaping 5 crystals, 2 trees, and a pond…",
    ]);
    // A summary names several objects, so it links to none of them.
    expect(published[1]).not.toHaveProperty("entityId");
    expect(published[1]).toMatchObject({ kind: "applied", runId: "run-1" });
  });

  it("flushes each window on its own and keeps a one-object window as it is", () => {
    vi.useFakeTimers();
    const published: AuthoringActivityDraft[] = [];
    const throttle = createAuthoringActivityThrottle((event) =>
      published.push(event),
    );
    throttle.publish(draft("waiting", "Waiting for a response…"));
    throttle.publish(draft("constructing", "Building Flower 1…"));
    throttle.publish(draft("constructing", "Building Flower 2…"));
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS);
    // The next window starts empty: earlier flowers are not counted again.
    const lantern = withAuthoringActivityEntity(
      draft("applied", "Lantern began to glow in the preview."),
      { id: "lantern" },
    );
    throttle.publish(
      draft("constructing", "Placed a seed for Lantern in the scene."),
    );
    throttle.publish(lantern);
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS);
    expect(published.map((event) => event.message)).toEqual([
      "Waiting for a response…",
      "Planting 2 flowers…",
      "Lantern began to glow in the preview.",
    ]);
    // One object keeps its latest update and its object link.
    expect(published[2]).toBe(lantern);
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS * 2);
    expect(published).toHaveLength(3);
  });

  it("shows a later update that names no object as the current state", () => {
    vi.useFakeTimers();
    const published: AuthoringActivityDraft[] = [];
    const throttle = createAuthoringActivityThrottle((event) =>
      published.push(event),
    );
    throttle.publish(draft("waiting", "Waiting for a response…"));
    throttle.publish(draft("applied", "Previewing the shape for Crystal 1."));
    throttle.publish(draft("applied", "Previewing the shape for Crystal 2."));
    throttle.publish(draft("applied", "Previewing the world rules."));
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS);
    expect(published.at(-1)?.message).toBe("Previewing the world rules.");
  });

  it("drops updates whose object is gone when the window flushes", () => {
    vi.useFakeTimers();
    const published: AuthoringActivityDraft[] = [];
    const throttle = createAuthoringActivityThrottle((event) =>
      published.push(event),
    );
    let gone = false;
    throttle.publish(draft("waiting"));
    throttle.publish(draft("applied", "Previewing the shape for Rock 1."));
    throttle.publish(
      draft("applied", "Previewing the shape for Rock 2."),
      () => !gone,
    );
    gone = true;
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS);
    expect(published.at(-1)?.message).toBe("Previewing the shape for Rock 1.");
  });

  it("coalesces nothing into nothing", () => {
    expect(coalesceAuthoringActivity([])).toBeUndefined();
  });

  it("reads the object and change from each update the editor publishes", () => {
    expect(parseAuthoringEntityUpdate("Building Crystal 3…")).toEqual({
      verb: "Planting",
      label: "Crystal 3",
    });
    expect(
      parseAuthoringEntityUpdate("Updated the shape for Big oak in the scene."),
    ).toEqual({ verb: "Shaping", label: "Big oak" });
    expect(
      parseAuthoringEntityUpdate("Updated Bridge and 2 linked copies."),
    ).toEqual({ verb: "Updating", label: "Bridge" });
    expect(parseAuthoringEntityUpdate("Added Lamp as a linked copy.")).toEqual({
      verb: "Adding",
      label: "Lamp",
    });
    expect(parseAuthoringEntityUpdate("Updated the world rules.")).toBe(
      undefined,
    );
    expect(parseAuthoringEntityUpdate("Applied the final scene update.")).toBe(
      undefined,
    );
    expect(parseAuthoringEntityUpdate("Waiting for a response…")).toBe(
      undefined,
    );
  });

  it("names object groups with everyday counted nouns", () => {
    expect(authoringLabelNoun("Crystal 3")).toBe("crystal");
    expect(authoringLabelNoun("Moving platform 2 (left)")).toBe("platform");
    expect(authoringLabelNoun("Tree of life")).toBe("tree");
    expect(authoringLabelNoun("Sunlight portal")).toBe("portal");
    const summary = (labels: string[], verb = "Shaping" as const) =>
      summarizeAuthoringUpdates(labels.map((label) => ({ verb, label })));
    expect(summary(["Pebbles", "Garden arch"])).toBe(
      "Shaping pebbles and an arch…",
    );
    expect(summary(["Bench 1", "Bench 2", "Berry 1", "Berry 2"])).toBe(
      "Shaping 2 benches and 2 berries…",
    );
    expect(
      summary(["Crystal 1", "Crystal 2", "Pond", "Tree", "Rock", "Arch"]),
    ).toBe("Shaping 2 crystals, a pond, and 3 more objects…");
    expect(summary(["Lantern"])).toBeUndefined();
    expect(summary(["Lantern", "Lantern"])).toBeUndefined();
    // The same object is counted once; most objects decide the verb.
    expect(
      summarizeAuthoringUpdates([
        { verb: "Planting", label: "Crystal 1" },
        { verb: "Planting", label: "Crystal 2" },
        { verb: "Shaping", label: "Crystal 1", entityId: "c1" },
        { verb: "Planting", label: "Quiet pond", entityId: "pond" },
      ]),
    ).toBe("Planting 2 crystals and a pond…");
    expect(summarizeAuthoringUpdates([])).toBeUndefined();
  });
  it("reads the initial wait as planning and keeps every other update", () => {
    const wait = { kind: "waiting", message: "Waiting for a response…" };
    expect(isInitialAuthoringWait(wait)).toBe(true);
    expect(authoringActivityCopy(wait, true)).toBe("Planning your world…");
    expect(authoringActivityCopy(wait, false)).toBe("Planning your change…");
    // Other waits and progress are shown as the editor published them.
    const review = { kind: "waiting", message: "Waiting for the review…" };
    expect(isInitialAuthoringWait(review)).toBe(false);
    expect(authoringActivityCopy(review, true)).toBe("Waiting for the review…");
    const progress = { kind: "applied", message: "Shaping 3 crystals…" };
    expect(authoringActivityCopy(progress, true)).toBe("Shaping 3 crystals…");
  });
});
