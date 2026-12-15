type AssetSearchCandidate = {
  readonly id: string;
  readonly label: string;
  readonly keywords: readonly string[];
  readonly summary: string;
  readonly useFor: readonly string[];
};

type Posting = {
  score: number;
  subject: boolean;
};

type PhrasePosting = {
  candidateIndex: number;
  kind: "label" | "keyword" | "usage";
  tokenCount: number;
};

type CandidateMatch = {
  score: number;
  subjectTerms: Set<string>;
  facets: Set<string>;
  exactId: boolean;
  exactSubject: number;
  roleMask: number;
};

type CandidateMeta = {
  readonly headToken: string;
  readonly packKey: string;
  readonly variantKey: string;
};

const MAX_RESULTS = 12;
const MAX_QUERY_CHARACTERS = 2048;
const MAX_QUERY_TOKENS = 32;
const MAX_PHRASE_TOKENS = 12;
const ROLE_COVERAGE_BONUS = 10_000;

// These qualities distinguish matching variants but cannot identify an object.
const STYLE_MODIFIERS = new Set([
  "detailed",
  "realistic",
  "photorealistic",
  "stylized",
]);

// Generic adjectives, numbers, colors, spatial qualifiers, and broad scene words
// boost a matched object without admitting unrelated categories on their own.
const NON_SUBJECT_MODIFIERS = new Set([
  ...STYLE_MODIFIERS,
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
  "small",
  "medium",
  "large",
  "big",
  "tiny",
  "short",
  "tall",
  "long",
  "wide",
  "narrow",
  "low",
  "high",
  "flat",
  "half",
  "full",
  "double",
  "single",
  "open",
  "closed",
  "solid",
  "plain",
  "simple",
  "straight",
  "curved",
  "round",
  "rounded",
  "square",
  "dimensional",
  "3d",
  "new",
  "old",
  "dead",
  "broken",
  "empty",
  "clear",
  "visible",
  "visibly",
  "distinct",
  "cohesive",
  "coordinated",
  "identifiable",
  "separate",
  "movable",
  "walkable",
  "traversable",
  "pickable",
  "playable",
  "usable",
  "working",
  "active",
  "locked",
  "matched",
  "matching",
  "weighted",
  "labeled",
  "raised",
  "layered",
  "darkened",
  "static",
  "moving",
  "animated",
  "interactive",
  "stable",
  "structural",
  "complete",
  "completion",
  "return",
  "start",
  "finish",
  "end",
  "side",
  "front",
  "back",
  "top",
  "bottom",
  "center",
  "left",
  "right",
  "inner",
  "outer",
  "near",
  "far",
  "red",
  "blue",
  "green",
  "yellow",
  "orange",
  "amber",
  "purple",
  "pink",
  "white",
  "black",
  "gray",
  "grey",
  "brown",
  "teal",
  "turquoise",
  "cyan",
  "gold",
  "golden",
  "silver",
  "crimson",
  "scarlet",
  "pale",
  "bright",
  "dark",
  "landmark",
  "structure",
  "piece",
  "item",
  "object",
  "prop",
  "part",
  "strip",
  "row",
  "activity",
  "trigger",
  "control",
  "motion",
  "success",
  "ui",
  "gravity",
  "ordinary",
  "general",
  "other",
  "extra",
  "several",
  "many",
  "real",
  "actual",
  "until",
  "over",
  "under",
  "above",
  "below",
  "between",
  "through",
  "around",
  "along",
  "across",
  "inside",
  "outside",
  "before",
  "after",
  "without",
  "about",
  "against",
  "toward",
  "towards",
  "that",
  "this",
  "these",
  "those",
  "both",
  "each",
  "every",
  "all",
  "some",
  "any",
  "more",
  "less",
  "most",
  "very",
  "just",
  "also",
  "still",
  "not",
  "no",
  "none",
]);

// Leading pack-style descriptors on character/animal labels should not claim
// geometric object queries (e.g. "Cube beaver" is an animal, not a weighted cube).
const LIVING_SUBJECT_TERMS = new Set([
  "animal",
  "pet",
  "creature",
  "character",
  "wildlife",
  "beaver",
  "bee",
  "bunny",
  "cat",
  "caterpillar",
  "crab",
  "dog",
  "fox",
  "frog",
  "bird",
  "fish",
]);

const CONDITION_CONJUNCTIONS = new Set(["until", "unless"]);

const VARIANT_DISTINGUISHERS = new Set([
  "small",
  "medium",
  "large",
  "wide",
  "narrow",
  "straight",
  "corner",
  "curved",
  "l",
  "shaped",
  "screen",
  "display",
  "open",
  "closed",
]);

const GARDEN_CONTEXT_TERMS = new Set([
  "planter",
  "plant",
  "garden",
  "flower",
  "soil",
  "sprinkler",
  "water",
  "bush",
  "hedge",
  "herb",
  "vegetable",
]);

const BEDROOM_CONTEXT_TERMS = new Set([
  "bedroom",
  "sleep",
  "pillow",
  "mattress",
  "bunk",
  "furniture",
]);

const AQUATIC_SCHOOL_CONTEXT_TERMS = new Set([
  "moving",
  "swim",
  "swimming",
  "coordinated",
  "animated",
  "fish",
  "underwater",
  "ocean",
  "reef",
  "sea",
  "pond",
  "aquarium",
]);

const CLASSROOM_CONTEXT_TERMS = new Set([
  "desk",
  "chair",
  "classroom",
  "chalkboard",
  "student",
  "teacher",
]);

const MARINE_PIER_CONTEXT_TERMS = new Set([
  "dock",
  "docking",
  "harbor",
  "harbour",
  "ferry",
  "boat",
  "ship",
  "watercraft",
  "port",
  "mooring",
  "marina",
  "wharf",
  "jetty",
]);

const ARCHITECTURE_BRANCH_CONTEXT_TERMS = new Set([
  "maze",
  "hedge",
  "corridor",
  "wall",
  "tunnel",
  "road",
  "track",
  "dungeon",
  "path",
]);

const WEAK_FALLBACK_EXPANSIONS: ReadonlyMap<string, readonly string[]> =
  new Map([
    ["trigger", ["pedestal", "switch", "plate", "button", "lever"]],
    ["pickable", ["can", "bottle", "carton", "cardboard box", "coin", "key"]],
  ]);

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "by",
  "for",
  "from",
  "in",
  "into",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
]);

function singularize(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.length > 4 && /(?:ches|shes|xes|zes|sses)$/.test(token)) {
    return token.slice(0, -2);
  }
  if (
    token.length > 3 &&
    token.endsWith("s") &&
    !token.endsWith("ss") &&
    !token.endsWith("us") &&
    !token.endsWith("is")
  ) {
    return token.slice(0, -1);
  }
  return token;
}

function morphologicalStems(token: string): string[] {
  const stems: string[] = [];
  if (token.length > 5 && token.endsWith("ing")) {
    const base = token.slice(0, -3);
    stems.push(base, `${base}e`);
    if (base.length > 2 && base[base.length - 1] === base[base.length - 2]) {
      stems.push(base.slice(0, -1));
    }
  } else if (token.length > 4 && token.endsWith("ed")) {
    const base = token.slice(0, -2);
    stems.push(base, token.slice(0, -1));
    if (base.length > 2 && base[base.length - 1] === base[base.length - 2]) {
      stems.push(base.slice(0, -1));
    }
  } else if (token.length > 6 && token.endsWith("able")) {
    const base = token.slice(0, -4);
    stems.push(base, `${base}e`);
  } else if (token.length > 5 && token.endsWith("ar")) {
    stems.push(`${token.slice(0, -2)}e`);
  } else if (token.length > 5 && token.endsWith("en")) {
    stems.push(token.slice(0, -2));
  }
  return stems.filter((stem) => stem.length >= 3 && stem !== token);
}

function tokenize(value: string): string[] {
  const plain = value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
  return (plain.match(/[\p{L}\p{N}]+/gu) ?? [])
    .map(singularize)
    .filter((token) => token.length > 0 && !STOP_WORDS.has(token));
}

// Curated symmetric object synonyms. Exact names retain their full ranking weight.
const ASSET_ROLE_ALIASES = [
  ["sofa", "couch", "settee"],
  ["armchair", "easy chair"],
  ["bookshelf", "bookcase"],
  ["nightstand", "bedside table"],
  ["stool", "backless seat"],
  ["cabinet", "cupboard"],
  ["chandelier", "ceiling candelabra"],
  ["cardboard box", "carton"],
  ["hand truck", "sack truck", "dolly"],
  ["gate latch", "gate catch"],
  ["wrench", "spanner"],
  ["spade", "shovel"],
  ["hand saw", "handsaw"],
  ["measuring tape", "tape measure"],
  ["gamepad", "game controller", "joypad"],
  ["life jacket", "life vest", "buoyancy aid"],
  ["boat", "watercraft"],
  ["drawbridge", "lifting bridge"],
  ["mushroom", "toadstool"],
  ["bush", "shrub"],
  ["campfire", "fire pit", "firepit"],
  ["taxi", "taxicab"],
  ["intersection", "road junction", "crossroads"],
  ["shopfront", "storefront", "shop row"],
  ["railway", "railroad"],
  ["space station", "orbital station"],
  ["trash can", "rubbish bin", "garbage can"],
  ["crystal", "gem", "jewel"],
  ["bin", "crate", "supply box"],
  ["pier", "dock", "wharf", "jetty"],
  ["plinth", "pedestal", "statue block"],
  ["courtyard", "floor stone", "stone floor"],
  ["street", "road straight", "straight road"],
  ["curb", "road curb", "sidewalk"],
  ["planter", "planter box", "flower bed"],
  ["sprinkler", "garden sprinkler"],
  ["maze", "hedge"],
  ["amber", "orange"],
  ["round", "rounded", "arched"],
  ["tin", "can"],
  ["lantern", "lamp"],
  ["l shaped", "corner"],
  ["module", "modular"],
] as const;

// One-way hypernym/role expansions from broad query concepts to concrete catalog
// terms without polluting reverse lookups (e.g. "treasure" stays focused on
// chests rather than expanding back to all pickups).
const QUERY_ROLE_EXPANSIONS: ReadonlyArray<
  readonly [string, readonly string[]]
> = [
  ["pickup", ["jewel", "gem", "coin", "key", "star", "treasure"]],
  ["litter", ["food tin", "drink can", "can", "bottle", "carton", "cardboard box"]],
  ["cube", ["crate", "cube", "box"]],
  ["beacon", ["warning", "outpost light", "signal light", "light"]],
  ["finish landmark", ["beacon", "outpost light", "warning", "flag"]],
  ["portal", ["gate frame", "archway", "gate"]],
  ["ring", ["gate frame", "archway", "gate"]],
  ["exit", ["gate frame", "gate", "doorway"]],
  ["threshold", ["doorway", "archway", "gated wall", "arch gate"]],
  ["frame", ["doorway", "archway", "gate frame"]],
  ["marker", ["flag", "sign", "arrow", "buoy"]],
  ["module", ["room", "modular", "corridor", "chamber"]],
  ["walkable module", ["space room", "room", "corridor", "chamber"]],
  ["maze", ["hedge module", "hedge"]],
  ["platform", ["platform surface", "floor tile", "deck", "floor"]],
  ["staging surface", ["platform surface", "floor tile", "platform"]],
  ["floating terrain", ["platform", "island"]],
  ["island", ["platform"]],
  ["courier", ["character", "archer", "adventurer"]],
  ["player", ["character", "archer", "adventurer", "hero"]],
  ["fish", ["tang", "bluetang", "parrotfish", "bass", "trout", "salmon"]],
  ["fish school", ["fish", "tang", "parrotfish", "bass"]],
  ["school of fish", ["fish", "tang", "parrotfish", "bass"]],
  ["overlook", ["terrain slope", "curved terrain", "terrain"]],
  ["lunar", ["moon", "moonbase", "space base"]],
  ["portable light", ["lantern", "lamp"]],
  ["console", ["control console with display", "computer screen", "control console", "computer", "terminal"]],
  ["lifting gate", ["metal gate", "iron gate", "portcullis"]],
  ["exit gate", ["arch gate", "gated wall"]],
  ["spawn entrance", ["archway", "doorway", "sign", "arrow"]],
  ["water activity", ["sprinkler", "fountain", "water"]],
];

// Collective hypernym terms whose target list represents distinct sub-types
// (e.g. litter = can + bottle + carton + box) where returning diverse sub-types
// is strictly better than repeating one sub-type.
const HETEROGENEOUS_EXPANSION_TERMS = new Set([
  "litter",
  "pickable",
  "pickup",
]);

const roleAliases = new Map<string, readonly string[]>();
function addRoleAlias(from: string, toList: readonly string[]) {
  const existing = roleAliases.get(from) ?? [];
  const merged = [...new Set([...existing, ...toList.filter((a) => a !== from)])];
  roleAliases.set(from, merged);
}
for (const names of ASSET_ROLE_ALIASES) {
  const phrases = names.map((name) => tokenize(name).join(" ")).filter(Boolean);
  for (const phrase of phrases) addRoleAlias(phrase, phrases);
}
for (const [source, targets] of QUERY_ROLE_EXPANSIONS) {
  const from = tokenize(source).join(" ");
  if (!from) continue;
  addRoleAlias(
    from,
    targets.map((name) => tokenize(name).join(" ")).filter(Boolean),
  );
}

function hasConcreteSubjectToken(tokens: readonly string[]): boolean {
  return tokens.some(
    (token) =>
      !NON_SUBJECT_MODIFIERS.has(token) || WEAK_FALLBACK_EXPANSIONS.has(token),
  );
}

function queryRoleSegments(segments: readonly string[]): {
  id: number;
  tokens: string[];
}[] {
  const rawParts = segments.flatMap((segment) =>
    segment
      .split(/[,;\n&]|\b(?:and|or|plus|alongside)\b/gi)
      .map((part) => tokenize(part))
      .filter((tokens) => tokens.length > 0),
  );
  // Keep modifier-only fragments (e.g. "start and finish ...") attached to their
  // neighbor so modifier pairs do not split one object role into fake roles.
  const roles: string[][] = [];
  for (const part of rawParts) {
    if (roles.length === 0) {
      roles.push([...part]);
      continue;
    }
    const prev = roles[roles.length - 1];
    if (!hasConcreteSubjectToken(prev) || !hasConcreteSubjectToken(part)) {
      prev.push(...part);
    } else {
      roles.push([...part]);
    }
  }
  const tokenCount = roles.reduce((count, role) => count + role.length, 0);
  if (tokenCount <= MAX_QUERY_TOKENS) {
    return roles.map((tokens, id) => ({ id, tokens }));
  }

  // Preserve the first and last tokens of long prompts without joining
  // fragments across the omitted middle.
  const halfLimit = MAX_QUERY_TOKENS / 2;
  let offset = 0;
  let nextId = 0;
  return roles.flatMap((tokens) => {
    const prefix = tokens.slice(0, Math.max(0, halfLimit - offset));
    const suffix = tokens.slice(Math.max(0, tokenCount - halfLimit - offset));
    offset += tokens.length;
    const fragments = [prefix, suffix].filter((fragment) => fragment.length);
    if (!fragments.length) return [];
    const id = nextId++;
    return fragments.map((fragment) => ({ id, tokens: fragment }));
  });
}

function countBits(value: number): number {
  let remaining = value >>> 0;
  let count = 0;
  while (remaining !== 0) {
    remaining &= remaining - 1;
    count += 1;
  }
  return count;
}

function phraseScore(phrasePosting: PhrasePosting): number {
  return phrasePosting.kind === "label"
    ? phrasePosting.tokenCount > 1
      ? 120
      : 80
    : phrasePosting.kind === "keyword"
      ? phrasePosting.tokenCount > 1
        ? 80
        : 35
      : phrasePosting.tokenCount > 1
        ? 60
        : 30;
}

function addPosting(
  postings: Map<string, Map<number, Posting>>,
  token: string,
  candidateIndex: number,
  score: number,
  subject: boolean,
) {
  const subjectMatch = subject && !NON_SUBJECT_MODIFIERS.has(token);
  let tokenPostings = postings.get(token);
  if (!tokenPostings) {
    tokenPostings = new Map();
    postings.set(token, tokenPostings);
  }

  const existing = tokenPostings.get(candidateIndex);
  if (existing) {
    existing.score = Math.max(existing.score, score);
    existing.subject ||= subjectMatch;
  } else {
    tokenPostings.set(candidateIndex, { score, subject: subjectMatch });
  }
}

function addPhrase(
  phrases: Map<string, PhrasePosting[]>,
  value: string,
  candidateIndex: number,
  kind: PhrasePosting["kind"],
) {
  const tokens = tokenize(value);
  if (
    tokens.length === 0 ||
    tokens.length > MAX_PHRASE_TOKENS ||
    tokens.every((token) => NON_SUBJECT_MODIFIERS.has(token))
  )
    return;
  const key = tokens.join(" ");
  const entries = phrases.get(key) ?? [];
  entries.push({ candidateIndex, kind, tokenCount: tokens.length });
  phrases.set(key, entries);
}

/**
 * Build a reusable index for exact phrases and curated aliases for asset prompt metadata. Searches read only
 * postings for their query terms, and return a stable, bounded shortlist.
 */
export function createAssetRetrievalIndex<T extends AssetSearchCandidate>(
  candidates: readonly T[],
): {
  search(
    query: string,
    limit: number,
    include?: (candidate: T) => boolean,
  ): readonly T[];
} {
  const postings = new Map<string, Map<number, Posting>>();
  const phrases = new Map<string, PhrasePosting[]>();
  const exactIds = new Map<string, number>();
  const candidateMeta: CandidateMeta[] = [];

  candidates.forEach((candidate, candidateIndex) => {
    // Namespaced IDs are useful only as complete identifiers. Their fragments
    // (for example, a source or category name) are not asset subjects.
    exactIds.set(candidate.id, candidateIndex);

    // A label suffix can describe a variant without identifying the object.
    // Preserve its ranking weight after a subject match, such as "bush".
    const primaryLabel = candidate.label.split(/\s+\/\s+|\s+\(/, 1)[0];
    const primaryTokens = tokenize(primaryLabel);
    const allTagTokens = new Set([
      ...primaryTokens,
      ...candidate.keywords.flatMap((keyword) => tokenize(keyword)),
    ]);
    const isLivingCandidate = [...allTagTokens].some((token) =>
      LIVING_SUBJECT_TERMS.has(token),
    );
    const headToken =
      [...primaryTokens]
        .reverse()
        .find((token) => !NON_SUBJECT_MODIFIERS.has(token)) ??
      primaryTokens[primaryTokens.length - 1] ??
      "";
    const idParts = candidate.id.toLowerCase().split(".");
    const packKey = idParts.slice(0, 2).join(".");
    const variantTokens = primaryTokens.filter((token) =>
      VARIANT_DISTINGUISHERS.has(token),
    );
    candidateMeta.push({
      headToken,
      packKey,
      variantKey: variantTokens.join(" "),
    });
    const subjectTerms = new Set(primaryTokens);
    for (const token of tokenize(candidate.label)) {
      const isLeadingCubeOnAnimal =
        isLivingCandidate && token === "cube" && headToken !== "cube";
      const weight = token === headToken ? 28 : 22;
      addPosting(
        postings,
        token,
        candidateIndex,
        isLeadingCubeOnAnimal ? 8 : weight,
        subjectTerms.has(token) && !isLeadingCubeOnAnimal,
      );
    }
    addPhrase(phrases, candidate.label, candidateIndex, "label");

    for (const keyword of candidate.keywords) {
      for (const token of tokenize(keyword)) {
        const isCubeOnAnimal =
          isLivingCandidate && token === "cube" && headToken !== "cube";
        addPosting(
          postings,
          token,
          candidateIndex,
          isCubeOnAnimal ? 6 : 20,
          !isCubeOnAnimal,
        );
      }
      addPhrase(phrases, keyword, candidateIndex, "keyword");
    }

    for (const value of candidate.useFor) {
      if (candidate.keywords.includes(value)) continue;
      for (const token of tokenize(value)) {
        const isCubeOnAnimal =
          isLivingCandidate && token === "cube" && headToken !== "cube";
        addPosting(
          postings,
          token,
          candidateIndex,
          isCubeOnAnimal ? 4 : 8,
          !isCubeOnAnimal,
        );
      }
      addPhrase(phrases, value, candidateIndex, "usage");
    }

    for (const token of tokenize(candidate.summary)) {
      addPosting(postings, token, candidateIndex, 3, false);
    }
  });

  // Downweight ubiquitous kit words without suppressing exact IDs or compound
  // subjects. Labels and rare object terms remain more useful than generic
  // material/scene vocabulary repeated across a large source pack.
  const termWeight = (term: string) =>
    Math.log1p(candidates.length / (1 + (postings.get(term)?.size ?? 0)));
  const phraseWeight = (tokens: readonly string[]) =>
    tokens.reduce((sum, term) => sum + termWeight(term), 0) / tokens.length;

  function search(
    query: string,
    limit: number,
    include?: (candidate: T) => boolean,
  ): readonly T[] {
    if (
      typeof query !== "string" ||
      query.length === 0 ||
      typeof limit !== "number" ||
      !Number.isFinite(limit) ||
      limit <= 0
    ) {
      return [];
    }

    const exactIndex = exactIds.get(query.trim().toLowerCase());
    if (exactIndex !== undefined) {
      const asset = candidates[exactIndex];
      return include === undefined || include(asset) ? [asset] : [];
    }

    const textSegments =
      query.length > MAX_QUERY_CHARACTERS
        ? [
            query.slice(0, MAX_QUERY_CHARACTERS / 2),
            query.slice(-MAX_QUERY_CHARACTERS / 2),
          ]
        : [query];
    const roleSegments = queryRoleSegments(textSegments);
    const terms = [...new Set(roleSegments.flatMap(({ tokens }) => tokens))];
    if (terms.length === 0) return [];

    const matches = new Map<number, CandidateMatch>();
    function matchFor(candidateIndex: number): CandidateMatch {
      let match = matches.get(candidateIndex);
      if (!match) {
        match = {
          score: 0,
          subjectTerms: new Set(),
          facets: new Set(),
          exactId: false,
          exactSubject: 0,
          roleMask: 0,
        };
        matches.set(candidateIndex, match);
      }
      return match;
    }

    for (const text of textSegments) {
      const ids = text.toLowerCase().match(/[a-z0-9]+(?:[.-][a-z0-9]+)+/g);
      for (const id of ids ?? []) {
        const candidateIndex = exactIds.get(id);
        if (candidateIndex !== undefined)
          matchFor(candidateIndex).exactId = true;
      }
    }

    // Contextual word-sense disambiguation for polysemous nouns (garden bed vs
    // bedroom bed, fish school vs classroom, marine pier vs bridge pier, maze
    // branch vs tree branch).
    const termSet = new Set(terms);
    const suppressedTokens = new Set<string>();
    const contextualExpansions = new Map<string, readonly string[]>();
    const hasAny = (vocab: ReadonlySet<string>) =>
      terms.some((token) => vocab.has(token));

    if (
      termSet.has("bed") &&
      hasAny(GARDEN_CONTEXT_TERMS) &&
      !hasAny(BEDROOM_CONTEXT_TERMS)
    ) {
      suppressedTokens.add("bed");
      contextualExpansions.set(
        "bed",
        termSet.has("water")
          ? ["sprinkler", "planter", "garden"]
          : ["planter", "potted plant", "garden"],
      );
    }
    if (
      termSet.has("school") &&
      hasAny(AQUATIC_SCHOOL_CONTEXT_TERMS) &&
      !hasAny(CLASSROOM_CONTEXT_TERMS)
    ) {
      suppressedTokens.add("school");
      contextualExpansions.set("school", [
        "fish",
        "tang",
        "parrotfish",
        "bass",
      ]);
    }
    if (termSet.has("pier") && hasAny(MARINE_PIER_CONTEXT_TERMS)) {
      suppressedTokens.add("pier");
      contextualExpansions.set("pier", ["dock platform", "dock", "wharf", "jetty"]);
    }
    if (termSet.has("branch") && hasAny(ARCHITECTURE_BRANCH_CONTEXT_TERMS)) {
      suppressedTokens.add("branch");
      contextualExpansions.set(
        "branch",
        termSet.has("maze") || termSet.has("hedge")
          ? ["l shaped hedge", "hedge module", "hedge curved"]
          : ["corner", "curved", "junction"],
      );
    }
    if (termSet.has("module") && termSet.has("walkable")) {
      suppressedTokens.add("module");
      contextualExpansions.set("module", [
        "space room",
        "room",
        "corridor",
        "chamber",
      ]);
    }

    const termRoleMask = new Map<string, number>();
    const termClauseWeight = new Map<string, number>();
    for (const role of roleSegments) {
      const roleBit = 1 << Math.min(role.id, 30);
      let inConditionClause = false;
      for (const token of role.tokens) {
        if (CONDITION_CONJUNCTIONS.has(token)) {
          inConditionClause = true;
          continue;
        }
        const weight = inConditionClause ? 0.25 : 1;
        termClauseWeight.set(
          token,
          Math.max(termClauseWeight.get(token) ?? 0, weight),
        );
        termRoleMask.set(token, (termRoleMask.get(token) ?? 0) | roleBit);
      }
    }

    function applyTokenPostings(
      term: string,
      subjectKey: string,
      factor: number,
      roleBits: number,
      subjectOnly: boolean,
    ) {
      const tokenPostings = postings.get(term);
      if (!tokenPostings) return;
      const weight = termWeight(term) * factor;
      for (const [candidateIndex, posting] of tokenPostings) {
        if (subjectOnly && !posting.subject) continue;
        const match = matchFor(candidateIndex);
        match.score += posting.score * weight;
        if (posting.subject) {
          match.subjectTerms.add(subjectKey);
          match.roleMask |= roleBits;
        }
      }
    }

    function applyAliasExpansion(
      phrase: string,
      aliases: readonly string[],
      roleBit: number,
      factor: number,
    ) {
      // Take the single best matching alias target per candidate so one query
      // word does not double-count assets whose tags list multiple synonyms.
      const best = new Map<
        number,
        {
          score: number;
          exactSubject: number;
          facet: string;
          subject: boolean;
        }
      >();
      const record = (
        candidateIndex: number,
        score: number,
        exactSubject: number,
        facet: string,
        subject: boolean,
      ) => {
        const prev = best.get(candidateIndex);
        if (
          !prev ||
          exactSubject + score > prev.exactSubject + prev.score ||
          (subject && !prev.subject)
        ) {
          best.set(candidateIndex, {
            score: Math.max(score, prev?.score ?? 0),
            exactSubject: Math.max(exactSubject, prev?.exactSubject ?? 0),
            facet: prev && prev.score + prev.exactSubject > score + exactSubject ? prev.facet : facet,
            subject: subject || Boolean(prev?.subject),
          });
        }
      };

      for (const alias of aliases) {
        const aliasTokens = alias.split(" ");
        for (const posting of phrases.get(alias) ?? []) {
          if (aliasTokens.length === 1 && posting.kind !== "label") continue;
          record(
            posting.candidateIndex,
            0,
            Math.floor(
              phraseScore(posting) * factor * phraseWeight(aliasTokens),
            ),
            alias,
            true,
          );
        }
        if (aliasTokens.length === 1) {
          const aliasToken = aliasTokens[0];
          const tokenPostings = postings.get(aliasToken);
          if (!tokenPostings) continue;
          const weight = termWeight(aliasToken) * factor;
          const isModifierAlias = NON_SUBJECT_MODIFIERS.has(aliasToken);
          for (const [candidateIndex, posting] of tokenPostings) {
            if (!isModifierAlias && !posting.subject) continue;
            record(
              candidateIndex,
              posting.score * weight,
              0,
              aliasToken,
              !isModifierAlias && posting.subject,
            );
          }
        } else {
          const requiredLists = aliasTokens
            .map((token) => postings.get(token))
            .filter((list): list is Map<number, Posting> => Boolean(list));
          if (requiredLists.length === aliasTokens.length) {
            const [first, ...rest] = requiredLists;
            const weight = phraseWeight(aliasTokens) * (factor * 0.92);
            for (const [candidateIndex, firstPosting] of first) {
              if (
                !firstPosting.subject &&
                !rest.some((list) => list.get(candidateIndex)?.subject)
              )
                continue;
              if (!rest.every((list) => list.has(candidateIndex))) continue;
              const combinedScore =
                (firstPosting.score +
                  rest.reduce(
                    (sum, list) =>
                      sum + (list.get(candidateIndex)?.score ?? 0),
                    0,
                  )) *
                weight;
              record(candidateIndex, combinedScore, 0, alias, true);
            }
          }
        }
      }

      const trackFacet = HETEROGENEOUS_EXPANSION_TERMS.has(phrase);
      for (const [candidateIndex, item] of best) {
        const match = matchFor(candidateIndex);
        match.score += item.score;
        match.exactSubject = Math.max(match.exactSubject, item.exactSubject);
        if (item.subject) {
          match.subjectTerms.add(phrase);
          if (trackFacet) {
            match.facets.add(`${phrase}:${item.facet}`);
          }
          match.roleMask |= roleBit;
        }
      }
    }

    for (const term of terms) {
      const roleBits = termRoleMask.get(term) ?? 0;
      const clauseFactor = termClauseWeight.get(term) ?? 1;
      if (suppressedTokens.has(term)) {
        const overrideAliases = contextualExpansions.get(term);
        if (overrideAliases) {
          applyAliasExpansion(term, overrideAliases, roleBits, 0.85 * clauseFactor);
        }
        continue;
      }
      const exactPostings = postings.get(term);
      if (exactPostings) {
        applyTokenPostings(term, term, clauseFactor, roleBits, false);
      }
      if (!NON_SUBJECT_MODIFIERS.has(term) || !exactPostings) {
        for (const stem of morphologicalStems(term)) {
          if (stem === term || NON_SUBJECT_MODIFIERS.has(stem)) continue;
          applyTokenPostings(stem, term, 0.85 * clauseFactor, roleBits, true);
        }
      }
    }

    // Query phrases stay within explicit roles and are bounded by the token
    // cap and indexed phrase length. Deduplicate repeated phrases within the
    // same role so repeating a query word does not double-count alias scores
    // over deduplicated direct token matches.
    for (const role of roleSegments) {
      const roleBit = 1 << Math.min(role.id, 30);
      const seenRolePhrases = new Set<string>();
      let conditionStart = role.tokens.findIndex((token) =>
        CONDITION_CONJUNCTIONS.has(token),
      );
      if (conditionStart === -1) conditionStart = role.tokens.length;
      for (let start = 0; start < role.tokens.length; start += 1) {
        if (CONDITION_CONJUNCTIONS.has(role.tokens[start])) continue;
        const endLimit = Math.min(
          role.tokens.length,
          start + MAX_PHRASE_TOKENS,
        );
        for (let end = start + 1; end <= endLimit; end += 1) {
          if (start < conditionStart && end > conditionStart) break;
          const phraseTokens = role.tokens.slice(start, end);
          const phrase = phraseTokens.join(" ");
          if (seenRolePhrases.has(phrase)) continue;
          seenRolePhrases.add(phrase);
          if (phraseTokens.length === 1 && suppressedTokens.has(phrase)) {
            continue;
          }
          const clauseFactor = start >= conditionStart ? 0.25 : 1;
          for (const posting of phrases.get(phrase) ?? []) {
            const match = matchFor(posting.candidateIndex);
            match.exactSubject = Math.max(
              match.exactSubject,
              phraseScore(posting) * phraseWeight(phraseTokens) * clauseFactor,
            );
            match.roleMask |= roleBit;
          }
          const aliases = roleAliases.get(phrase);
          if (aliases && aliases.length > 0) {
            applyAliasExpansion(phrase, aliases, roleBit, 0.7 * clauseFactor);
          }
        }
      }
    }

    // Apply weak fallback hypernyms ONLY for role segments that produced zero
    // concrete subject matches so normal concrete queries stay sharp.
    for (const role of roleSegments) {
      const roleBit = 1 << Math.min(role.id, 30);
      let roleHasSubject = false;
      for (const match of matches.values()) {
        if (match.subjectTerms.size > 0 && (match.roleMask & roleBit) !== 0) {
          roleHasSubject = true;
          break;
        }
      }
      if (roleHasSubject) continue;
      for (const token of role.tokens) {
        const fallback = WEAK_FALLBACK_EXPANSIONS.get(token);
        if (fallback) {
          applyAliasExpansion(token, fallback, roleBit, 0.65);
        }
      }
    }

    const remaining = [...matches.entries()].filter(
      ([candidateIndex, match]) =>
        (include === undefined || include(candidates[candidateIndex])) &&
        (match.subjectTerms.size > 0 || match.exactId),
    );
    const selected: number[] = [];
    const coveredTerms = new Set<string>();
    const coveredFacets = new Set<string>();
    const selectedPackHeadCounts = new Map<string, number>();
    const roleCounts = new Map<number, number>();
    const availableRoles = remaining.reduce(
      (mask, [, match]) => mask | match.roleMask,
      0,
    );
    const roleBitsList: number[] = [];
    for (let bit = 0; bit < 31; bit += 1) {
      if ((availableRoles & (1 << bit)) !== 0) {
        roleBitsList.push(1 << bit);
        roleCounts.set(1 << bit, 0);
      }
    }
    const coverRoles = roleBitsList.length > 1;
    let coveredRoles = 0;
    const resultLimit = Math.min(MAX_RESULTS, Math.floor(limit));

    while (selected.length < resultLimit && remaining.length > 0) {
      let minRoleMask = 0;
      if (coverRoles) {
        let minCount = Number.POSITIVE_INFINITY;
        for (const bit of roleBitsList) {
          const hasRemainingForBit = remaining.some(
            ([, match]) => (match.roleMask & bit) !== 0,
          );
          if (!hasRemainingForBit) continue;
          const count = roleCounts.get(bit) ?? 0;
          if (count < minCount) {
            minCount = count;
            minRoleMask = bit;
          } else if (count === minCount) {
            minRoleMask |= bit;
          }
        }
      }

      let bestPosition = 0;
      let bestAdjustedScore = Number.NEGATIVE_INFINITY;
      for (let position = 0; position < remaining.length; position += 1) {
        const [candidateIndex, match] = remaining[position];
        const meta = candidateMeta[candidateIndex];
        let termNovelty = 0;
        for (const term of match.subjectTerms) {
          if (!coveredTerms.has(term)) termNovelty += 1;
        }
        let facetNovelty = 0;
        for (const facet of match.facets) {
          if (!coveredFacets.has(facet)) facetNovelty += 1;
        }
        const newRoles = match.roleMask & ~coveredRoles;
        const firstNewRole = newRoles
          ? 31 - Math.clz32(newRoles & -newRoles)
          : 32;
        const balanceRoles = match.roleMask & minRoleMask;
        const packHeadKey = `${meta.packKey}:${meta.headToken}`;
        const packHeadCount = selectedPackHeadCounts.get(packHeadKey) ?? 0;
        // Allow up to 2 complementary items from the same pack+noun (e.g. straight
        // + corner, large + small) with zero penalty; discourage 3x+ flooding.
        const packFloodPenalty = packHeadCount >= 2 ? 45 * (packHeadCount - 1) : 0;
        const adjustedScore =
          (match.exactId ? 1_000_000 : 0) +
          (coverRoles
            ? countBits(newRoles) * ROLE_COVERAGE_BONUS +
              (newRoles ? 1000 / (firstNewRole + 1) : 0) +
              (balanceRoles ? 140 : 0)
            : 0) +
          match.exactSubject +
          match.score +
          Math.min(termNovelty, 8) * 6 +
          Math.min(facetNovelty, 4) * 140 -
          packFloodPenalty;
        if (adjustedScore > bestAdjustedScore) {
          bestAdjustedScore = adjustedScore;
          bestPosition = position;
        }
      }

      const [candidateIndex, match] = remaining.splice(bestPosition, 1)[0];
      selected.push(candidateIndex);
      const meta = candidateMeta[candidateIndex];
      const packHeadKey = `${meta.packKey}:${meta.headToken}`;
      selectedPackHeadCounts.set(
        packHeadKey,
        (selectedPackHeadCounts.get(packHeadKey) ?? 0) + 1,
      );
      coveredRoles |= match.roleMask;
      for (const bit of roleBitsList) {
        if ((match.roleMask & bit) !== 0) {
          roleCounts.set(bit, (roleCounts.get(bit) ?? 0) + 1);
        }
      }
      for (const term of match.subjectTerms) coveredTerms.add(term);
      for (const facet of match.facets) coveredFacets.add(facet);
    }

    return Object.freeze(
      selected.map((candidateIndex) => candidates[candidateIndex]),
    );
  }

  return Object.freeze({ search });
}
