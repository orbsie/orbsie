/**
 * Plain-language summaries of a burst of creation updates. The activity
 * throttle collects the entity updates of each two-second window and shows
 * one line such as "Shaping 5 crystals, 2 trees and a pond…" instead of the
 * last object's technical update. A window with one object, as a live model
 * streams them, reads "Shaping a second crystal…". Per-object detail stays in
 * diagnostics.
 */

export type AuthoringSummaryVerb =
  "Planting" | "Shaping" | "Updating" | "Building" | "Adding";

export type AuthoringEntityUpdate = {
  verb: AuthoringSummaryVerb;
  /** The object's label as the update names it. */
  label: string;
};

// The entity updates run() publishes, most specific first. Each names one
// object through authoringEntityLabel(); anything else is not an entity update.
const ENTITY_UPDATES: readonly [RegExp, AuthoringSummaryVerb][] = [
  [/^Building (.+)…$/u, "Planting"],
  [/^Placed a seed for (.+) in the scene\.$/u, "Planting"],
  [/^(.+) began to glow in the preview\.$/u, "Planting"],
  [/^(.+) is taking shape in the preview\.$/u, "Shaping"],
  [/^(.+) began to take shape in the preview\.$/u, "Shaping"],
  [/^The new shape for (.+) appeared in the preview\.$/u, "Shaping"],
  [/^Preparing (.+) geometry…$/u, "Shaping"],
  [/^Previewing the shape for (.+)\.$/u, "Shaping"],
  [/^Updated the shape for (.+) in the scene\.$/u, "Shaping"],
  [/^Previewing changes to (.+)\.$/u, "Updating"],
  [/^Changes to (.+) appeared in the preview\.$/u, "Updating"],
  [/^Updated (.+) and \d+ linked cop(?:y|ies)\.$/u, "Updating"],
  [/^Updated (.+) and checked its connections\.$/u, "Updating"],
  [/^Updated (.+) in the scene\.$/u, "Updating"],
  [/^Built (.+) in the scene\.$/u, "Building"],
  [/^Added (.+) as (?:a linked|an independent) copy\.$/u, "Adding"],
];

/** The object and kind of change an update names, if it names one. */
export function parseAuthoringEntityUpdate(
  message: string,
): AuthoringEntityUpdate | undefined {
  for (const [pattern, verb] of ENTITY_UPDATES) {
    const label = pattern.exec(message)?.[1]?.trim();
    if (label) return { verb, label };
  }
}

// A Map, so a label like "Constructor" never reads an inherited key.
const IRREGULAR_PLURALS = new Map(
  Object.entries({
    child: "children",
    deer: "deer",
    elf: "elves",
    fish: "fish",
    foot: "feet",
    goose: "geese",
    knife: "knives",
    leaf: "leaves",
    loaf: "loaves",
    man: "men",
    mouse: "mice",
    person: "people",
    sheep: "sheep",
    shelf: "shelves",
    tooth: "teeth",
    wolf: "wolves",
    woman: "women",
  }),
);

function plural(noun: string) {
  const irregular = IRREGULAR_PLURALS.get(noun);
  if (irregular) return irregular;
  if (/[^aeiou]y$/.test(noun)) return `${noun.slice(0, -1)}ies`;
  if (/(?:s|x|z|ch|sh)$/.test(noun)) return `${noun}es`;
  return `${noun}s`;
}

/** Whether an English noun already reads as plural, like "pebbles". */
function looksPlural(noun: string) {
  return /[^su]s$/.test(noun) && !/(?:ss|is|us)$/.test(noun);
}

// A label's head noun comes before these: "Pine by the dock" is a pine.
const PREPOSITIONS = new Set([
  "of",
  "by",
  "near",
  "on",
  "in",
  "at",
  "with",
  "beside",
  "behind",
  "under",
  "over",
  "above",
  "below",
  "beneath",
  "for",
  "from",
  "to",
  "along",
  "alongside",
  "across",
  "around",
  "between",
  "inside",
  "outside",
  "next",
  "atop",
  "against",
  "beyond",
  "among",
  "past",
  "through",
  "into",
  "onto",
  "toward",
  "towards",
  "facing",
  "opposite",
  "within",
  "upon",
]);

// Words that place or number an object rather than name it, when they follow
// the noun: "Tall pine east", "Glow crystal five", "Tree B".
const PLACEMENT_WORDS = new Set([
  "north",
  "south",
  "east",
  "west",
  "northeast",
  "northwest",
  "southeast",
  "southwest",
  "north-east",
  "north-west",
  "south-east",
  "south-west",
  "left",
  "right",
  "front",
  "rear",
  "back",
  "center",
  "centre",
  "middle",
  "top",
  "bottom",
  "upper",
  "lower",
  "inner",
  "outer",
  "near",
  "far",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
  "last",
]);
// "Tree west side" and "Rock north corner" are still a tree and a rock.
const PLACEMENT_NOUNS = new Set(["side", "corner", "end", "edge"]);
// A pose before a preposition: "Arrow pointing to exit" is an arrow.
const POSE_PARTICIPLES = new Set([
  "pointing",
  "hanging",
  "leading",
  "facing",
  "sitting",
  "standing",
  "floating",
  "resting",
  "leaning",
]);
// Words that open an instruction or a direction rather than name an object:
// "Click to release the drummer", "Back to planet".
const LEADING_NON_NOUNS = new Set([
  "click",
  "tap",
  "press",
  "touch",
  "push",
  "pull",
  "hold",
  "use",
  "go",
  "return",
  "back",
]);

/** The words before a label's first preposition, or after it for an instruction. */
function headWords(words: string[]): string[] {
  const preposition = words.findIndex(
    (word, index) => index > 0 && PREPOSITIONS.has(word.toLowerCase()),
  );
  if (preposition <= 0) return words;
  const before = words.slice(0, preposition);
  let after = words.slice(preposition + 1);
  while (after.length > 1 && /^(?:the|a|an)$/i.test(after[0]))
    after = after.slice(1);
  if (
    after.length &&
    before.every((word) => LEADING_NON_NOUNS.has(word.toLowerCase()))
  )
    return headWords(after);
  return before.length > 1 &&
    POSE_PARTICIPLES.has(before.at(-1)!.toLowerCase())
    ? before.slice(0, -1)
    : before;
}

/**
 * The everyday noun a label groups under: "Crystal 3" and "crystal" are both
 * "crystal", "Friendly tree" is "tree", "Tree of life" and "Pine by the dock"
 * name their first noun, and "Tall pine east" is a pine. A tail after a dash
 * or colon is a note about the object, not its name. Labels that are not
 * plain words keep their own name.
 */
export function authoringLabelNoun(label: string): string {
  const head = label
    .replace(/\s*\([^)]*\)\s*$/u, "")
    .split(/\s+[—–-]\s+|\s*[—–:;,→]\s*/u)
    .find((part) => /\p{L}/u.test(part));
  const stem = (head ?? "").replace(/[\s#._-]*\d+$/u, "").trim();
  let words: string[] = stem.match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? [];
  if (!words.length) return label.trim();
  words = headWords(words);
  while (words.length > 1) {
    const last = words.at(-1)!.toLowerCase();
    const before = words.at(-2)!.toLowerCase();
    if (
      // "Spinning top" is a top, not a placement.
      (PLACEMENT_WORDS.has(last) &&
        !((last === "top" || last === "back") && before.endsWith("ing"))) ||
      // A trailing single letter is an identifier: "Tree B".
      /^\p{L}$/u.test(last) ||
      (PLACEMENT_NOUNS.has(last) && PLACEMENT_WORDS.has(before))
    )
      words = words.slice(0, -1);
    else break;
  }
  return words.at(-1)!.toLowerCase();
}

function countPhrase(noun: string, count: number) {
  const english = /^[a-z]+$/.test(noun);
  if (count === 1) {
    if (!english || looksPlural(noun)) return noun;
    return `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun}`;
  }
  return english && !looksPlural(noun)
    ? `${count} ${plural(noun)}`
    : `${count} × ${noun}`;
}

function list(items: string[]) {
  return new Intl.ListFormat("en", {
    style: "long",
    type: "conjunction",
  }).format(items);
}

const MAX_GROUPS = 3;

const ORDINALS = [
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
];

/**
 * The objects a run has named so far, in the order it first named them, so
 * updates that arrive one object at a time read as "a crystal", then "a
 * second crystal", instead of the same line again.
 */
export type AuthoringRunObjects = {
  /** Each object's noun, by object key. */
  nouns: Map<string, string>;
  /** The id-keyed object that an update without an id joins, by label. */
  idForLabel: Map<string, string>;
};

export function createAuthoringRunObjects(): AuthoringRunObjects {
  return { nouns: new Map(), idForLabel: new Map() };
}

// A run rarely names more than a few hundred objects; keep the record bounded.
const RUN_OBJECT_LIMIT = 1024;

/** Record an object in its run and return how many of its kind came first. */
function rememberObject(
  run: AuthoringRunObjects,
  key: string,
  label: string,
  noun: string,
) {
  const unkeyed = `label:${label.toLowerCase()}`;
  // The object was first named without its id; it keeps its place.
  if (key !== unkeyed && run.nouns.has(unkeyed)) {
    if (run.nouns.has(key)) run.nouns.delete(unkeyed);
    else
      run.nouns = new Map(
        [...run.nouns].map(([entry, value]) => [
          entry === unkeyed ? key : entry,
          value,
        ]),
      );
  }
  if (!run.nouns.has(key) && run.nouns.size < RUN_OBJECT_LIMIT)
    run.nouns.set(key, noun);
  let before = 0;
  for (const [entry, value] of run.nouns) {
    if (entry === key) break;
    if (value === noun) before += 1;
  }
  return before;
}

/**
 * One object in plain words: "a crystal", "a second crystal", or "the pond"
 * for a change to an object the world already has.
 */
function singlePhrase(
  noun: string,
  verb: AuthoringSummaryVerb,
  before: number,
) {
  if (!/^[a-z]+$/.test(noun) || looksPlural(noun)) return noun;
  if (before === 0)
    return verb === "Updating" ? `the ${noun}` : countPhrase(noun, 1);
  const ordinal = ORDINALS[before - 1];
  return ordinal ? `a ${ordinal} ${noun}` : `another ${noun}`;
}

/**
 * One line for the objects a burst of updates touched, with the change most
 * of them are going through: "Planting 2 trees and a pond…", or for a single
 * object "Shaping a second crystal…". Each object is counted once, by its
 * entity id when the update has one. Given the run's objects, a single object
 * is told apart from earlier ones of its kind.
 */
export function summarizeAuthoringUpdates(
  updates: readonly (AuthoringEntityUpdate & { entityId?: string })[],
  run: AuthoringRunObjects = createAuthoringRunObjects(),
): string | undefined {
  return describeAuthoringUpdates(updates, run)?.message;
}

/** The summary of a burst of updates and how many objects it covers. */
export function describeAuthoringUpdates(
  updates: readonly (AuthoringEntityUpdate & { entityId?: string })[],
  run: AuthoringRunObjects = createAuthoringRunObjects(),
): { message: string; objects: number } | undefined {
  if (!updates.length) return;
  // The latest change of each object, in first-seen order. An update without
  // an id joins the object with an id and the same label in this burst, or
  // else the one the run last named with that label.
  const burstIds = new Map<string, string>();
  for (const { label, entityId } of updates)
    if (entityId) burstIds.set(label.toLowerCase(), `id:${entityId}`);
  const objects = new Map<string, AuthoringEntityUpdate>();
  for (const { verb, label, entityId } of updates) {
    const name = label.toLowerCase();
    const key = entityId
      ? `id:${entityId}`
      : (burstIds.get(name) ?? run.idForLabel.get(name) ?? `label:${name}`);
    objects.set(key, { verb, label });
  }
  for (const [name, key] of burstIds) run.idForLabel.set(name, key);
  const remembered = [...objects].map(([key, { verb, label }]) => {
    const noun = authoringLabelNoun(label);
    return { verb, noun, before: rememberObject(run, key, label, noun) };
  });
  if (remembered.length === 1) {
    const [{ verb, noun, before }] = remembered;
    return {
      message: `${verb} ${singlePhrase(noun, verb, before)}…`,
      objects: 1,
    };
  }
  const verbs = new Map<AuthoringSummaryVerb, number>();
  for (const { verb } of remembered)
    verbs.set(verb, (verbs.get(verb) ?? 0) + 1);
  const latestVerb = updates.at(-1)!.verb;
  let verb = latestVerb;
  for (const [candidate, count] of verbs)
    if (count > (verbs.get(verb) ?? 0)) verb = candidate;
  // A kind with one object here reads as that object, as on its own.
  const groups = new Map<string, { count: number; before: number }>();
  for (const { noun, before } of remembered) {
    const group = groups.get(noun);
    groups.set(noun, { count: (group?.count ?? 0) + 1, before });
  }
  const ordered = [...groups].sort((a, b) => b[1].count - a[1].count);
  const shown = ordered.length > MAX_GROUPS ? MAX_GROUPS - 1 : MAX_GROUPS;
  const phrases = ordered
    .slice(0, shown)
    .map(([noun, { count, before }]) =>
      count === 1 ? singlePhrase(noun, verb, before) : countPhrase(noun, count),
    );
  const rest = ordered
    .slice(shown)
    .reduce((total, [, { count }]) => total + count, 0);
  if (rest) phrases.push(`${rest} more ${rest === 1 ? "object" : "objects"}`);
  return { message: `${verb} ${list(phrases)}…`, objects: remembered.length };
}

/** The update a run publishes while it waits for the model's first record. */
export const INITIAL_AUTHORING_WAIT_MESSAGE = "Waiting for a response…";

/** Whether an update is a run's initial wait for the model. */
export function isInitialAuthoringWait(activity: {
  kind: string;
  message: string;
}) {
  return (
    activity.kind === "waiting" &&
    activity.message === INITIAL_AUTHORING_WAIT_MESSAGE
  );
}

/**
 * Where a progress line's run is: still building, completed, or ended some
 * other way (failed, stopped, paused).
 */
export type AuthoringRunState = "building" | "completed" | "ended";

// The finished form of the steps a progress line can start with. A step whose
// first words are not here keeps them.
const FINISHED_STEPS: readonly [string, string][] = [
  ["Adding", "Added"],
  ["Applying", "Applied"],
  ["Building", "Built"],
  ["Checking", "Checked"],
  ["Continuing", "Continued"],
  ["Inspecting", "Inspected"],
  ["Looking up", "Looked up"],
  ["Placing", "Placed"],
  ["Planning", "Planned"],
  ["Planting", "Planted"],
  ["Refining", "Refined"],
  ["Restoring", "Restored"],
  ["Reviewing", "Reviewed"],
  ["Saving", "Saved"],
  ["Setting up", "Set up"],
  ["Shaping", "Shaped"],
  ["Testing", "Tested"],
  ["Updating", "Updated"],
];

/**
 * How a progress line reads once its run has ended: never with the trailing
 * ellipsis of work in progress. After a completed run its step reads as done
 * ("Shaped a tree"); after a run that ended otherwise the step may not have
 * finished, so it keeps its words ("Shaping a tree").
 */
export function settledAuthoringStep(copy: string, completed: boolean) {
  if (!copy.endsWith("…")) return copy;
  const step = copy.slice(0, -1).trimEnd();
  if (!completed) return step;
  const finished = FINISHED_STEPS.find(([doing]) =>
    step.startsWith(`${doing} `),
  );
  return finished ? `${finished[1]}${step.slice(finished[0].length)}` : step;
}

// A run's outcome line is final copy, never a step in progress.
const OUTCOME_KINDS = new Set(["completed", "paused", "cancelled", "failed"]);

/**
 * The words the chat shows for an update. The initial wait reads as the
 * planning it is; every other update is shown as it was published. Once the
 * run has ended, a progress line reads as a finished step.
 */
export function authoringActivityCopy(
  activity: { kind: string; message: string },
  firstBuild: boolean,
  run: AuthoringRunState = "building",
) {
  const copy = !isInitialAuthoringWait(activity)
    ? activity.message
    : firstBuild
      ? "Planning your world…"
      : "Planning your change…";
  return run === "building" || OUTCOME_KINDS.has(activity.kind)
    ? copy
    : settledAuthoringStep(copy, run === "completed");
}
