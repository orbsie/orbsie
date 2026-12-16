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
  retainAuthoringActivityEntities,
  withAuthoringActivityEntity,
  type AuthoringActivity,
  type AuthoringActivityDraft,
} from "../src/lib/authoring-activity";
import {
  authoringActivityCopy,
  authoringLabelNoun,
  createAuthoringRunObjects,
  isInitialAuthoringWait,
  parseAuthoringEntityUpdate,
  settledAuthoringStep,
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

  it("flushes each window on its own and links a one-object summary to its object", () => {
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
    const lanternEntity = { id: "lantern" };
    const lantern = withAuthoringActivityEntity(
      draft("applied", "Lantern began to glow in the preview."),
      lanternEntity,
    );
    throttle.publish(
      draft("constructing", "Placed a seed for Lantern in the scene."),
    );
    throttle.publish(lantern);
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS);
    expect(published.map((event) => event.message)).toEqual([
      "Waiting for a response…",
      "Planting 2 flowers…",
      "Planting a lantern…",
    ]);
    // A summary of one object keeps that object's link.
    expect(published[2]).toMatchObject({
      entityId: "lantern",
      kind: "applied",
    });
    expect(
      authoringActivityEntity(published[2]!, {
        id: "project-1",
        revision: 0,
        entities: [lanternEntity],
      }),
    ).toBe(lanternEntity);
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
    throttle.publish(draft("applied", "Updating the game rules…"));
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS);
    expect(published.at(-1)?.message).toBe("Updating the game rules…");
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
    // Only the rock that is still there is counted.
    expect(published.at(-1)?.message).toBe("Shaping a rock…");
  });

  it("coalesces nothing into nothing", () => {
    expect(coalesceAuthoringActivity([])).toBeUndefined();
  });

  it("summarizes one object per window, as a live model streams them", () => {
    vi.useFakeTimers();
    const published: AuthoringActivityDraft[] = [];
    const throttle = createAuthoringActivityThrottle((event) =>
      published.push(event),
    );
    throttle.publish(draft("waiting", "Waiting for a response…"));
    const labels = ["Crystal 1", "Crystal 2", "Crystal 3", "Quiet pond"];
    const entities = labels.map((_, index) => ({ id: `object-${index}` }));
    // Each object takes about five seconds: a seed, then its shape.
    for (const [index, label] of labels.entries()) {
      vi.advanceTimersByTime(3_000);
      throttle.publish(
        withAuthoringActivityEntity(
          draft("constructing", `Placed a seed for ${label} in the scene.`),
          entities[index]!,
        ),
      );
      vi.advanceTimersByTime(900);
      throttle.publish(
        withAuthoringActivityEntity(
          draft("applied", `${label} is taking shape in the preview.`),
          entities[index]!,
        ),
      );
      vi.advanceTimersByTime(900);
      throttle.publish(
        withAuthoringActivityEntity(
          draft("applied", `Previewing the shape for ${label}.`),
          entities[index]!,
        ),
      );
      vi.advanceTimersByTime(1_200);
    }
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS);
    const messages = published.map((event) => event.message);
    expect(messages).toEqual([
      "Waiting for a response…",
      "Planting a crystal…",
      "Shaping a crystal…",
      "Planting a second crystal…",
      "Shaping a second crystal…",
      "Planting a third crystal…",
      "Shaping a third crystal…",
      "Planting a pond…",
      "Shaping a pond…",
    ]);
    // No technical step or numbered label reaches the chat.
    expect(
      messages.filter((message) =>
        /Previewing|Placed a seed|in the preview|Crystal \d/.test(message),
      ),
    ).toEqual([]);
    // Every line keeps the link to the one object it describes.
    expect(published.slice(1).map((event) => event.entityId)).toEqual(
      entities.flatMap(({ id }) => [id, id]),
    );
    const project = { id: "project-1", revision: 0, entities };
    retainAuthoringActivityEntities(entities, entities);
    expect(authoringActivityEntity(published[3]!, project)).toBe(entities[1]);
  });

  it("starts each run's objects afresh", () => {
    vi.useFakeTimers();
    const published: AuthoringActivityDraft[] = [];
    const throttle = createAuthoringActivityThrottle((event) =>
      published.push(event),
    );
    throttle.publish(draft("applied", "Previewing the shape for Crystal 1."));
    vi.advanceTimersByTime(AUTHORING_ACTIVITY_INTERVAL_MS);
    throttle.publish({
      ...draft("applied", "Previewing the shape for Crystal 2."),
      runId: "run-2",
    });
    expect(published.map((event) => event.message)).toEqual([
      "Shaping a crystal…",
      "Shaping a crystal…",
    ]);
  });

  it("tells later objects of a kind apart and changes from new objects", () => {
    const run = createAuthoringRunObjects();
    const one = (verb: "Planting" | "Updating", label: string, id?: string) =>
      summarizeAuthoringUpdates([{ verb, label, entityId: id }], run);
    expect(one("Updating", "Quiet pond", "pond")).toBe("Updating the pond…");
    expect(one("Planting", "Crystal 1", "c1")).toBe("Planting a crystal…");
    // The same object again is still the first crystal.
    expect(one("Planting", "Crystal 1", "c1")).toBe("Planting a crystal…");
    expect(one("Planting", "Crystal 2", "c2")).toBe(
      "Planting a second crystal…",
    );
    // An update without an id joins the object with its label.
    expect(one("Planting", "Crystal 2")).toBe("Planting a second crystal…");
    for (let crystal = 3; crystal <= 10; crystal++)
      one("Planting", `Crystal ${crystal}`, `c${crystal}`);
    expect(one("Planting", "Crystal 10", "c10")).toBe(
      "Planting a tenth crystal…",
    );
    expect(one("Planting", "Crystal 11", "c11")).toBe(
      "Planting another crystal…",
    );
    expect(one("Planting", "Orb", "orb")).toBe("Planting an orb…");
    // Beside other objects, one of a kind still reads as that object.
    expect(
      summarizeAuthoringUpdates(
        [
          { verb: "Shaping", label: "Crystal 12", entityId: "c12" },
          { verb: "Shaping", label: "Crystal 2", entityId: "c2" },
          { verb: "Shaping", label: "Garden arch", entityId: "arch" },
        ],
        run,
      ),
    ).toBe("Shaping 2 crystals and an arch…");
    expect(
      summarizeAuthoringUpdates(
        [
          { verb: "Shaping", label: "Garden arch", entityId: "arch-2" },
          { verb: "Shaping", label: "Crystal 13", entityId: "c13" },
        ],
        run,
      ),
    ).toBe("Shaping a second arch and another crystal…");
    // Words that are not plain English nouns keep their own name.
    expect(one("Planting", "Árbol 1", "a1")).toBe("Planting árbol…");
    expect(one("Planting", "Árbol 2", "a2")).toBe("Planting árbol…");
    // With two objects of one label, an update without an id joins the one
    // its burst names, not the one the run named last.
    const twins = createAuthoringRunObjects();
    summarizeAuthoringUpdates(
      [{ verb: "Planting", label: "Lantern", entityId: "lantern" }],
      twins,
    );
    summarizeAuthoringUpdates(
      [{ verb: "Planting", label: "Lantern", entityId: "other" }],
      twins,
    );
    expect(
      summarizeAuthoringUpdates(
        [
          { verb: "Shaping", label: "Lantern" },
          { verb: "Shaping", label: "Lantern", entityId: "lantern" },
        ],
        twins,
      ),
    ).toBe("Shaping a lantern…");
    // An object first named without its id keeps its place once it has one.
    const later = createAuthoringRunObjects();
    summarizeAuthoringUpdates([{ verb: "Planting", label: "Lamp" }], later);
    expect(
      summarizeAuthoringUpdates(
        [{ verb: "Shaping", label: "Lamp", entityId: "lamp" }],
        later,
      ),
    ).toBe("Shaping a lamp…");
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
    // The steps that name no object are not object updates.
    for (const step of [
      "Setting up the game rules…",
      "Updating the game rules…",
      "Updating the sky and light…",
      "Placing your starting point…",
      "Adding the finishing touches…",
      "Saving your progress so far…",
      "Testing the game controls and objectives…",
    ])
      expect(parseAuthoringEntityUpdate(step)).toBe(undefined);
    expect(parseAuthoringEntityUpdate("Waiting for a response…")).toBe(
      undefined,
    );
  });

  // Labels recorded in the release replays (scenarios b, c and the edit) and
  // in docs/evidence scene reports. The noun is the object's head noun, not
  // the label's last word.
  it.each([
    ["Tall pine east", "pine"],
    ["Forest tree west", "tree"],
    ["Pine by the dock", "pine"],
    ["Red mushroom", "mushroom"],
    ["Locked brass gate", "gate"],
    ["Purple delivery dock", "dock"],
    ["Decorative Gear 11", "gear"],
    ["Blue courier key 17", "key"],
    ["Terrazzo puzzle floor", "floor"],
    ["Glowing crystal 2 of 5", "crystal"],
    ["Glow Crystal Five", "crystal"],
    ["Sunny Tree Three", "tree"],
    ["Moving Platform One", "platform"],
    ["Moving platforms 1 → 2 → 3", "platforms"],
    ["Rose on the first arc", "rose"],
    ["Stone landing beside the lamp", "landing"],
    ["Stone reference outside the lamp radius", "reference"],
    ["Collectible behind wall", "collectible"],
    ["Golden arcade courier with navy cap and sneakers", "courier"],
    ["Crab — waiting for sea lavender tea", "crab"],
    ["Gull — waiting for sea mint tea", "gull"],
    ["Sea-glass stove — tap to brew or improve", "stove"],
    ["Sea lavender — gather in wave two", "lavender"],
    ["Drummer beat lamp — green means NOW", "lamp"],
    [
      "Final velvet curtain — click after the golden lighting change",
      "curtain",
    ],
    ["Stage lighting wash — blue to gold", "wash"],
    ["Handheld mint frosted-glass lantern", "lantern"],
    ["Crystal-powered portal", "portal"],
    ["Built-in crystal", "crystal"],
    ["Middle platform", "platform"],
    ["Last platform", "platform"],
    ["Tree B", "tree"],
    ["Rock north corner", "rock"],
    ["Wall left", "wall"],
    ["East", "east"],
    ["Pebbles", "pebbles"],
    // A pose before a preposition, an instruction, and a placement word that
    // is the object itself.
    ["Arrow pointing to exit", "arrow"],
    ["Lamp hanging from the ceiling", "lamp"],
    ["Back to planet", "planet"],
    ["Click to release the drummer", "drummer"],
    ["Go to the next level", "level"],
    ["Spinning top", "top"],
  ])("names %j by its head noun %j", (label, noun) => {
    expect(authoringLabelNoun(label)).toBe(noun);
  });

  it("summarizes the replayed forest build without direction words", () => {
    const summary = (labels: string[]) =>
      summarizeAuthoringUpdates(
        labels.map((label) => ({ verb: "Shaping" as const, label })),
      );
    expect(summary(["Locked brass gate", "Tall pine east"])).toBe(
      "Shaping a gate and a pine…",
    );
    expect(
      summary(["Forest tree west", "Tall pine east", "Red mushroom"]),
    ).toBe("Shaping a tree, a pine, and a mushroom…");
    expect(summary(["Pine by the dock"])).toBe("Shaping a pine…");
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
    expect(summary(["Lantern"])).toBe("Shaping a lantern…");
    expect(summary(["Lantern", "Lantern"])).toBe("Shaping a lantern…");
    // A label that is an inherited object key is still a plain noun.
    expect(summary(["Constructor 1", "Constructor 2"])).toBe(
      "Shaping 2 constructors…",
    );
    expect(summary(["Constructor"])).toBe("Shaping a constructor…");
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
    expect(authoringActivityCopy(progress, true, "building")).toBe(
      "Shaping 3 crystals…",
    );
  });

  it("reads a progress line as a finished step once its run has ended", () => {
    const line = (message: string, kind = "applied") => ({ kind, message });
    // A completed run's steps read as done, without an ellipsis.
    for (const [progress, done] of [
      ["Shaping 3 platforms and a pond…", "Shaped 3 platforms and a pond"],
      ["Planting a second tree…", "Planted a second tree"],
      ["Updating the pond…", "Updated the pond"],
      ["Building a maze…", "Built a maze"],
      ["Adding the finishing touches…", "Added the finishing touches"],
      ["Setting up the game rules…", "Set up the game rules"],
      ["Updating the game rules…", "Updated the game rules"],
      ["Updating the sky and light…", "Updated the sky and light"],
      ["Placing your starting point…", "Placed your starting point"],
      ["Saving your progress so far…", "Saved your progress so far"],
      [
        "Testing the game controls and objectives…",
        "Tested the game controls and objectives",
      ],
      ["Looking up models in the catalog…", "Looked up models in the catalog"],
      // A step without a known finished form keeps its words.
      ["Still working…", "Still working"],
      [
        "Couldn’t add a bridge; keeping everything else…",
        "Couldn’t add a bridge; keeping everything else",
      ],
    ])
      expect(authoringActivityCopy(line(progress), true, "completed")).toBe(
        done,
      );
    // After a failed or stopped run a step may not have finished.
    expect(authoringActivityCopy(line("Shaping a tree…"), true, "ended")).toBe(
      "Shaping a tree",
    );
    expect(
      authoringActivityCopy(
        line("Adding the finishing touches…"),
        false,
        "ended",
      ),
    ).toBe("Adding the finishing touches");
    // The initial wait settles as the planning it read as.
    expect(
      authoringActivityCopy(
        line("Waiting for a response…", "waiting"),
        true,
        "completed",
      ),
    ).toBe("Planned your world");
    // A line without an ellipsis and every outcome line are kept as written.
    expect(
      authoringActivityCopy(
        line("First on the plan: Shape the lantern case", "waiting"),
        true,
        "completed",
      ),
    ).toBe("First on the plan: Shape the lantern case");
    for (const kind of ["completed", "failed", "cancelled", "paused"])
      expect(
        authoringActivityCopy(
          line("Couldn’t reach the model; try again…", kind),
          true,
          "ended",
        ),
      ).toBe("Couldn’t reach the model; try again…");
    // A word that only starts like a known step is not that step.
    expect(settledAuthoringStep("Shapingly odd…", true)).toBe("Shapingly odd");
  });
});
