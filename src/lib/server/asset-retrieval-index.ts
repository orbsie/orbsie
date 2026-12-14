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
  exactId: boolean;
  exactSubject: number;
  roleMask: number;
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

function tokenize(value: string): string[] {
  const plain = value
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
  return (plain.match(/[\p{L}\p{N}]+/gu) ?? [])
    .map(singularize)
    .filter((token) => token.length > 0 && !STOP_WORDS.has(token));
}

// Curated object names. Exact names retain their full ranking weight.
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
  ["shopfront", "storefront"],
  ["railway", "railroad"],
  ["space station", "orbital station"],
  ["trash can", "rubbish bin", "garbage can"],
] as const;

const roleAliases = new Map<string, readonly string[]>();
for (const names of ASSET_ROLE_ALIASES) {
  const phrases = names.map((name) => tokenize(name).join(" "));
  for (const phrase of phrases)
    roleAliases.set(
      phrase,
      phrases.filter((alias) => alias !== phrase),
    );
}

function queryRoleSegments(segments: readonly string[]): {
  id: number;
  tokens: string[];
}[] {
  const roles = segments.flatMap((segment) =>
    segment
      .split(/[,;\n&]|\b(?:and|or|plus|alongside)\b/gi)
      .map((part) => tokenize(part))
      .filter((tokens) => tokens.length > 0),
  );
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
  const subjectMatch = subject && !STYLE_MODIFIERS.has(token);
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
    tokens.every((token) => STYLE_MODIFIERS.has(token))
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

  candidates.forEach((candidate, candidateIndex) => {
    // Namespaced IDs are useful only as complete identifiers. Their fragments
    // (for example, a source or category name) are not asset subjects.
    exactIds.set(candidate.id, candidateIndex);

    // A label suffix can describe a variant without identifying the object.
    // Preserve its ranking weight after a subject match, such as "bush".
    const primaryLabel = candidate.label.split(/\s+\/\s+|\s+\(/, 1)[0];
    const subjectTerms = new Set(tokenize(primaryLabel));
    for (const token of tokenize(candidate.label))
      addPosting(postings, token, candidateIndex, 24, subjectTerms.has(token));
    addPhrase(phrases, candidate.label, candidateIndex, "label");

    for (const keyword of candidate.keywords) {
      for (const token of tokenize(keyword)) {
        addPosting(postings, token, candidateIndex, 20, true);
      }
      addPhrase(phrases, keyword, candidateIndex, "keyword");
    }

    for (const value of candidate.useFor) {
      if (candidate.keywords.includes(value)) continue;
      for (const token of tokenize(value)) {
        addPosting(postings, token, candidateIndex, 8, true);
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

    for (const term of terms) {
      const tokenPostings = postings.get(term);
      if (!tokenPostings) continue;
      for (const [candidateIndex, posting] of tokenPostings) {
        const match = matchFor(candidateIndex);
        match.score += posting.score * termWeight(term);
        if (posting.subject) match.subjectTerms.add(term);
      }
    }

    // Query phrases stay within explicit roles and are bounded by the token
    // cap and indexed phrase length.
    for (const role of roleSegments) {
      for (let start = 0; start < role.tokens.length; start += 1) {
        const endLimit = Math.min(
          role.tokens.length,
          start + MAX_PHRASE_TOKENS,
        );
        for (let end = start + 1; end <= endLimit; end += 1) {
          const phrase = role.tokens.slice(start, end).join(" ");
          for (const posting of phrases.get(phrase) ?? []) {
            const match = matchFor(posting.candidateIndex);
            match.exactSubject = Math.max(
              match.exactSubject,
              phraseScore(posting) *
                phraseWeight(role.tokens.slice(start, end)),
            );
            match.roleMask |= 1 << role.id;
          }
          for (const alias of roleAliases.get(phrase) ?? []) {
            for (const posting of phrases.get(alias) ?? []) {
              const match = matchFor(posting.candidateIndex);
              match.subjectTerms.add(phrase);
              match.exactSubject = Math.max(
                match.exactSubject,
                Math.floor(
                  phraseScore(posting) * 0.7 * phraseWeight(alias.split(" ")),
                ),
              );
              match.roleMask |= 1 << role.id;
            }
          }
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
    const availableRoles = remaining.reduce(
      (mask, [, match]) => mask | match.roleMask,
      0,
    );
    const coverRoles = countBits(availableRoles) > 1;
    let coveredRoles = 0;
    const resultLimit = Math.min(MAX_RESULTS, Math.floor(limit));

    while (selected.length < resultLimit && remaining.length > 0) {
      let bestPosition = 0;
      let bestAdjustedScore = Number.NEGATIVE_INFINITY;
      for (let position = 0; position < remaining.length; position += 1) {
        const [candidateIndex, match] = remaining[position];
        let novelty = 0;
        for (const term of match.subjectTerms) {
          if (!coveredTerms.has(term)) novelty += 1;
        }
        const newRoles = match.roleMask & ~coveredRoles;
        const firstNewRole = newRoles
          ? 31 - Math.clz32(newRoles & -newRoles)
          : 32;
        const adjustedScore =
          (match.exactId ? 1_000_000 : 0) +
          (coverRoles
            ? countBits(newRoles) * ROLE_COVERAGE_BONUS +
              (newRoles ? 1000 / (firstNewRole + 1) : 0)
            : 0) +
          match.exactSubject +
          match.score +
          Math.min(novelty, 8) * 6;
        if (adjustedScore > bestAdjustedScore) {
          bestAdjustedScore = adjustedScore;
          bestPosition = position;
        }
      }

      const [candidateIndex, match] = remaining.splice(bestPosition, 1)[0];
      selected.push(candidateIndex);
      coveredRoles |= match.roleMask;
      for (const term of match.subjectTerms) coveredTerms.add(term);
    }

    return Object.freeze(
      selected.map((candidateIndex) => candidates[candidateIndex]),
    );
  }

  return Object.freeze({ search });
}
