import { catalogPartHasTransform } from "./catalog-part-edits";
import { applyArtDirectionPatch } from "./art-direction";
import { isGameCreationClarification } from "./authoring-game-intent";
import type { GameProgram } from "./game-program";
import type { Entity, Group, ModelCommand, Project } from "./protocol";

export class AuthoringEditScopeError extends Error {
  constructor(
    readonly code:
      "stale-base" | "ambiguous-target" | "outside-scope" | "needs-selection",
    message: string,
    /** Objects an ambiguous request could mean, so the UI can offer them. */
    readonly candidateIds: readonly string[] = [],
  ) {
    super(message);
    this.name = "AuthoringEditScopeError";
  }
}

type Intent = "material" | "geometry" | "general";
export type AuthoringEditIntent = Intent;

/**
 * Why an edit that did not ask to change movement left it alone. The whole
 * edit is refused, so the copy says nothing else changed either.
 */
export function unrequestedBehaviorCopy(intent?: Intent) {
  return intent === "material"
    ? "This edit was limited to the object’s look, so I didn’t change how it moves. Nothing was changed."
    : "This edit didn’t ask to change how the object moves, so I left its movement as it was. Nothing was changed.";
}

/**
 * The model changed how a selected object moves when the request did not
 * ask for that. Rewording the request may help; the model may also get it
 * right on another try.
 */
export class UnrequestedBehaviorError extends AuthoringEditScopeError {
  constructor(intent: Intent) {
    super("outside-scope", unrequestedBehaviorCopy(intent));
    this.name = "UnrequestedBehaviorError";
  }
}
type SceneNode = Entity | Group;
type GameRule = GameProgram["rules"][number];
type ScopedGameAction = GameRule["actions"][number]["type"];
type GameOutcome = "win" | "lose";
// Actions that only move one object along its own path.
const motionActions = new Set<ScopedGameAction>([
  "move_path",
  "animate_transform",
  "stop_motion",
]);
type EnvironmentField =
  "sky" | "ground" | "water" | "lighting" | "palette" | "camera";
type Selection = {
  kind: "selected";
  intent: Intent;
  selectedId: string;
  targetId: string;
  entityIds: ReadonlySet<string>;
  groupIds: ReadonlySet<string>;
  removalIds: ReadonlySet<string>;
  allowParts: boolean;
  allowStandaloneAdditions: boolean;
  allowDuplicate: boolean;
  allowDecals: boolean;
  allowBehavior: boolean;
  allowCollider: boolean;
  gameActions: ReadonlySet<ScopedGameAction>;
  gameOutcomes: ReadonlySet<GameOutcome>;
  environmentFields: ReadonlySet<EnvironmentField>;
  sharedGeometryIds: ReadonlySet<string>;
};

export type AuthoringEditScope = (
  | {
      kind: "project";
      intent: "general";
      selectedId?: undefined;
      redesign?: true;
    }
  | Selection
) & {
  projectId: string;
  baseRevision: number;
};

// An immutable snapshot is private to this process. The provider receives only
// the public intent and target summary and cannot authorize its own writes.
const baselines = new WeakMap<AuthoringEditScope, Project>();

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length &&
      left.every((value, i) => sameValue(value, right[i]))
    );
  if (
    !left ||
    !right ||
    typeof left !== "object" ||
    typeof right !== "object" ||
    Array.isArray(left) ||
    Array.isArray(right)
  )
    return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  return (
    Object.keys(a).every((key) => sameValue(a[key], b[key])) &&
    Object.keys(b).every((key) => a[key] !== undefined || b[key] === undefined)
  );
}

function outsideScope(
  message = "This update tried to change an object outside the selection. Select the object you want to edit and try again.",
): never {
  throw new AuthoringEditScopeError("outside-scope", message);
}

function staleBase(): never {
  throw new AuthoringEditScopeError(
    "stale-base",
    "The world changed while this edit was running. Retry from the current revision.",
  );
}

function baselineFor(scope: AuthoringEditScope) {
  const baseline = baselines.get(scope);
  if (!baseline) staleBase();
  return baseline;
}

const wholeWorldRequest =
  /^(?:please\s+)?(?:completely\s+)?(?:rebuild|replace|redesign|remake|reset|regenerate)\s+(?:(?:the|this|my)\s+)?(?:entire|whole)\s+(?:world|scene|game)(?:[.!\s]*$|\s+(?:with|from scratch|as|into|using|around|to)\b)/i;
const worldPreservation =
  /\b(?:except|preserve|keep|leave|retain|unchanged|instead|do not|don't|only change)\b/i;
const materialRequest =
  /\b(?:recolou?r|colou?r|palette|tint|textures?|materials?|finish|paint|glossy|matte|shiny|roughness|metalness|brass|bronze|copper|ceramic|chrome|metallic|marble|wooden|red|orange|yellow|green|teal|blue|pink|purple|white|black|grey|gray|beige)\b|#[a-f0-9]{6}\b/i;
const directMaterialAction =
  /^(?:please\s+)?(?:recolou?r|colou?r|paint|tint|texture|refinish)\b/i;
const materialAction =
  /^(?:please\s+)?(?:recolou?r|colou?r|paint|tint|texture|polish|change|set|make|give|turn|apply|swap|switch|refinish)\b/i;
const shapeRequest =
  /\b(?:reshape|remodel|resize|rebuild|replace|sculpt|curve|curved|round|rounded|taper|tapering|flatten|stretch|rotate|move|shift|scale|extrude|widen|shorten|lengthen|enlarge|shrink|larger|smaller|bigger|taller|shorter|wider|narrower|thicker|thinner|giant|dimensions?|diameter|radius|height|width|shape|geometry|mesh)\b/i;
const newIdentity =
  /\b(?:turn|convert)\b[^.!?]{0,90}\binto\b|\bmake\s+(?:this|it|the selected (?:object|model))\s+(?:an?|into)\b/i;
const preserveShape =
  /\b(?:keep|retain|preserve|do not change|don't change|without changing)\b[^.!?;,]{0,55}\b(?:geometry|mesh|shape|silhouette|dimensions|pose|size)\b|\b(?:same|unchanged)\s+(?:geometry|mesh|shape|silhouette)\b/i;
const appearanceOnly =
  /\b(?:only|just)\s+(?:change\s+)?(?:the\s+)?(?:recolou?r|colou?r|material|finish|texture|tint|paint)\b/i;
const addPart =
  /\b(?:add|attach|build|create|insert|replace|expand|assemble)\b[^.!?]{0,55}\b(?:parts?|components?|assembly|pieces?|modules?|handle|railing|blade|cap|leg|fin|wheel|wing|door|lid|brace)s?\b/i;
const createStandalone =
  /^(?:please\s+)?(?:use\s+[^.!?]{1,35}\s+to\s+)?(?:add|build|create|generate|make|place)\s+(?:a|an|another|new|one|two|three|\d+)\s+\S/i;
const nextToSelection =
  /\b(?:beside|near|next to|alongside|elsewhere|separate)\b/i;
const attachToSelection =
  /\b(?:onto|(?:to|on|inside|of)\s+(?:this|it|the selected))\b/i;
const addOutcomeTrigger =
  /^(?:please\s+)?(?:add|create|set up)\s+(?:(?:a|an|the|new)\s+)*(finish|win|victory|loss|lose|defeat)\s+trigger\b/i;
const decalRequest = /\b(?:decals?|stickers?|badge|logo|painted mark)\b/i;
// How an object moves or plays: "make it spin", "make this slower", "make the
// platform move side to side".
const behaviorWord =
  /\b(?:behaviou?rs?|mov(?:e|es|ing)|movement|motion|spin(?:s|ning)?|rotat(?:e|es|ing)|turn(?:s|ing)?(?=\s+(?:around|round|slowly|quickly|gently|in (?:a )?circles?)\b|$)|float(?:s|ing)?|hover(?:s|ing)?|bob(?:s|bing)?|sway(?:s|ing)?|wobbl(?:e|es|ing)|orbit(?:s|ing)?|patrol(?:s|ling)?|drift(?:s|ing)?|puls(?:e|es|ing)|jump(?:s|ing)?|fly|flies|flying|roll(?:s|ing)?|swing(?:s|ing)?|shak(?:e|es|ing)|wiggl(?:e|es|ing)|danc(?:e|es|ing)|slow(?:s|ly|er|ed)?|fast(?:er)?|quick(?:ly|er)?|speed(?:s|ier)?|bounc(?:e|es|y|ing)|animat(?:e|ed|es|ing|ion)|collect(?:ible|able)?|stop(?=\s+(?:moving|spinning|rotating|turning|floating|bobbing|bouncing)\b|$)|static|stationary|solid(?!\s+(?:colou?rs?|red|orange|yellow|green|teal|blue|pink|purple|white|black|gr[ae]y|beige|gold|silver)\b))\b/i;
// A repeating path is always motion, never a one-time placement.
const oscillation =
  /\b(?:back (?:and|&) forth|to (?:and|&) fro|side to side|left (?:and|&) right|up (?:and|&) down|round (?:and|&) round|around (?:and|&) around|in (?:a )?circles?|continuously|constantly|forever|on a loop|in a loop)\b/i;
// Clauses split at "and", so keep a repeating path in one clause.
const pairedMotion =
  /\b(up|back|left|to|round|around)\s+and\s+(down|forth|right|fro|round|around)\b/gi;
// A motion word naming the object ("the moving platform") is not a request.
const motionModifier =
  /\b((?:the|this|that|these|those|a|an|my|each|every|all|both|other)\s+(?:[a-z]+\s+)?)(?:moving|spinning|rotating|turning|floating|hovering|bobbing|swaying|wobbling|orbiting|patrolling|drifting|pulsing|bouncing|rolling|swinging|flying|jumping|dancing)\s+(?=[a-z])/gi;
// Nor is a pace, play or look word before a noun: "the slow platform",
// "a fast red stripe", "the red platform". A word after the noun still asks
// ("make the platform slow down", "make the platform fast again").
const describingWord =
  /\b((?:the|this|that|these|those|a|an|my|each|every|all|both|other)\s+(?:[a-z]+\s+)?)(?:slow|fast|quick|speedy|bouncy|static|stationary|solid|collect[ia]ble|red|orange|yellow|green|teal|blue|pink|purple|white|black|gr[ae]y|beige|gold(?:en)?|silver|glossy|matte|shiny|metallic|wooden|brass|bronze|copper|ceramic|chrome|marble)\s+(?=[a-z])(?!(?:and|or|but|as|than|to|too|so|for|with|while|when|until|like|by|in|on|at|from|of|again|enough|instead|now|please|down|up|around|round|away|off|out|over)\b|[a-z]+ly\b)/gi;
// A motion verb right after the object: "make it spin", "have the platform
// float". In a request about the object's look only this asks for motion.
const motionVerbFirst =
  /^(?:please\s+)?(?:(?:make|have|let|get)\s+(?:it|this|that|them|these|those|(?:the|this|that|these|those|my|each|every|all|both)(?:\s+[a-z]+){1,3})\s+(?:also\s+)?)?(?:mov(?:e|es|ing)|spin(?:s|ning)?|rotat(?:e|es|ing)|float(?:s|ing)?|hover(?:s|ing)?|bob(?:s|bing)?|sway(?:s|ing)?|wobbl(?:e|es|ing)|orbit(?:s|ing)?|patrol(?:s|ling)?|drift(?:s|ing)?|puls(?:e|es|ing)|jump(?:s|ing)?|fly|flies|flying|roll(?:s|ing)?|swing(?:s|ing)?|shak(?:e|es|ing)|wiggl(?:e|es|ing)|danc(?:e|es|ing)|bounc(?:e|es|ing)|animat(?:e|es|ing))\b/i;
// ", fast" or ", slowly" after a request says how to do it, not a new request.
const mannerOnly =
  /^(?:(?:very|really|so|real|nice and)\s+)?(?:slowly|quickly|fast|quick|gently|smoothly|asap|now|please|right away|right now|immediately|thanks|thank you)$/i;
// "Move it left 2 meters", "move it next to the pond", "rotate it 90
// degrees": a one-time change of place, not a way of moving.
const placementMove =
  /\b(?:mov(?:e|es|ing)|shift|nudge|slide|push|pull|drag|put|place|position|reposition|rotat(?:e|es|ing)|turn(?:s|ing)?|spin|roll|raise|lower|lift|bring|tilt|flip)\b[^.!?;]*?(?:\b(?:to|toward|towards|into|onto|next to|closer|nearer|farther|further|beside|behind|in front of|above|below|under|over|near|away from|left|right|up|down|forwards?|back|backwards?|north|south|east|west)\b|\d+(?:\.\d+)?\s*(?:°|(?:m|meters?|metres?|units?|cm|ft|feet|foot|degrees?|deg|blocks?|tiles?|spaces?|steps?)\b))/i;
const imperativePlacement =
  /^(?:please\s+)?(?:move|shift|nudge|slide|push|pull|drag|put|place|position|reposition|rotate|turn|roll|raise|lower|lift|tilt|flip)\b/i;
const motionManner =
  /\b(?:slow(?:ly|er)?|fast(?:er)?|quick(?:ly|er)?|speed|gently|smoothly)\b/i;

const clauseBoundary = /[.!?;\n]|\b(?:and then|then|and|but)\b/i;
const preservingClause =
  /^(?:keep|preserve|retain|without|do not|don't|never|avoid)\b/i;

function withoutDescribingWords(text: string) {
  let request = text;
  for (let previous = ""; previous !== request; ) {
    previous = request;
    request = request
      .replace(motionModifier, "$1")
      .replace(describingWord, "$1");
  }
  return request;
}

/**
 * Whether a request asks to change how an object moves or plays, not where
 * it is or how it looks: "make it spin", "make the middle platform slower",
 * "make it float up and down". "Move it left 2 meters", "rotate this", "move
 * it next to the pond", "paint the moving platform red" and "make the slow
 * platform pink" are not.
 */
function requestsBehavior(instruction: string) {
  return instruction
    .replace(pairedMotion, "$1 & $2")
    .split(clauseBoundary)
    .some((clause) => {
      // A one-time move anywhere in the clause keeps the whole clause a
      // placement: "rotate it slowly, 90 degrees".
      const placement = placementMove.test(withoutDescribingWords(clause));
      return clause.split(",").some((text, index) => {
        const part = text.trim();
        if (
          !part ||
          preservingClause.test(part) ||
          directMaterialAction.test(part) ||
          (index > 0 && mannerOnly.test(part))
        )
          return false;
        const request = withoutDescribingWords(part);
        if (oscillation.test(request)) return true;
        if (!behaviorWord.test(request) || placement) return false;
        // "Make it pink fast": a look request asks for motion only with a
        // motion verb, as in "make it pulse pink".
        if (
          materialAction.test(request) &&
          materialRequest.test(request) &&
          !motionVerbFirst.test(request)
        )
          return false;
        return !imperativePlacement.test(request) || motionManner.test(request);
      });
    });
}
const duplicateRequest = /^(?:please\s+)?(?:duplicate|copy|clone)\b/i;
const removeTarget = /^(?:please\s+)?(?:remove|delete|erase)\s+(?:the\s+)?/i;
const directEditTarget =
  /^(?:please\s+)?(?:recolou?r|colou?r|paint|tint|change|adjust|polish|make|resize|reshape|scale|move|rotate|remove|delete|erase|duplicate|copy|clone|replace|rebuild|redesign|remake|regenerate|round|flatten|stretch|widen|shorten|enlarge|shrink)\s+(?:(the)\s+)?/i;
const selectedReference = /^(?:this|it|selected)(?:\s|$)/;
const localDetail =
  /^(?:(?:left|right|upper|lower|front|rear|back|inner|outer|middle|center|central|top|bottom|rounded|flat)\s+)*(?:object|model|group|shape|geometry|mesh|surfaces?|colou?r|finish|texture|material|dimensions?|profile|silhouette|body|bases?|caps?|stem|trunk|branch(?:es)?|top|sides?|edges?|rim|shell|frame|openings?|corners?|handles?|lids?|rings?|legs?|supports?|panels?|inserts?|petals?|ribbons?|faces?|feet|foot|tip|underside|height|width|depth|diameter|radius|rotation|position|scale)(?=$|\s+(?:of|on|to|into|with|by|along|around|over|again|more|less|darker|lighter|slightly|a|an|wider|narrower|bigger|smaller|higher|taller|shorter|thicker|thinner|longer|deeper|shallower|\d+)\b)/;
const existingSurfaceDetail =
  /^(?:atlas strip|(?:\w+\s+)?grain)(?=$|\s+(?:to|by|along|around|\d+)\b)/;
const worldSubject =
  /^(?:(?:entire|whole|little|saved|current)\s+)?(?:world|scene|game)(?:$|\s+(?:s|coherent|readable|warmer|cooler|brighter|darker|more|less|with|using|as|to)\b)/;

function isSelectedDetail(value: string, node: SceneNode) {
  const geometry = "geometry" in node ? node.geometry : undefined;
  const partNames =
    geometry?.kind === "generated"
      ? ("backend" in geometry.job
          ? geometry.job.recipe.nodes
          : geometry.job.parts
        ).map(({ id }) => id)
      : [];
  const namedDetails = [
    ...partNames,
    ...(node.anchors ?? []).map(({ name }) => name),
  ];
  if (
    namedDetails.some((name) => {
      const normalized = words(name);
      return value === normalized || value.startsWith(`${normalized} `);
    })
  )
    return true;
  if (
    "color" in node &&
    (node.surface || node.surfaceSlots?.length) &&
    existingSurfaceDetail.test(value)
  )
    return true;

  // Unnamed mesh parts can still be addressed by a familiar feature name.
  // Strip the requested finish before matching that name.
  const firstSpace = value.indexOf(" ");
  const modifier =
    firstSpace >= 0
      ? value.slice(firstSpace + 1).match(materialRequest)?.index
      : undefined;
  const subject =
    modifier !== undefined
      ? value.slice(0, firstSpace + 1 + modifier).trimEnd()
      : value;
  if (
    geometry &&
    geometry.kind !== "custom" &&
    geometry.kind !== "generated" &&
    geometry.kind !== "asset" &&
    (subject === geometry.kind ||
      (subject.startsWith(`${geometry.kind} `) &&
        shapeRequest.test(subject.slice(geometry.kind.length))))
  )
    return true;
  return (
    localDetail.test(subject) ||
    (firstSpace >= 0 &&
      materialRequest.test(value.slice(0, firstSpace)) &&
      localDetail.test(subject.slice(firstSpace + 1)))
  );
}

function words(value: string) {
  return (
    value
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(" ") ?? ""
  );
}

function nameMatchLength(value: string, name: string) {
  const normalized = words(name);
  return normalized.length >= 2 &&
    (value === normalized || value.startsWith(`${normalized} `))
    ? normalized.length
    : 0;
}

function matchingNameLength(value: string, node: SceneNode) {
  return Math.max(
    nameMatchLength(value, node.label),
    nameMatchLength(value, node.id),
  );
}

function singular(word: string) {
  return word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word;
}

/**
 * The words that name a node itself: its label ("Tree / default"), the name
 * of its catalog asset ("kenney.nature.fence-gate") or generated model, or
 * its primitive kind. `labelOnly` keeps the label, the name people see.
 */
function ownNouns(node: SceneNode, labelOnly = false) {
  const geometry = !labelOnly && "geometry" in node ? node.geometry : undefined;
  const names = [node.label];
  if (geometry?.kind === "asset")
    names.push(geometry.assetId.slice(geometry.assetId.lastIndexOf(".") + 1));
  else if (geometry?.kind === "generated") {
    if ("backend" in geometry.job) names.push(geometry.job.recipe.output);
  } else if (
    geometry &&
    geometry.kind !== "custom" &&
    geometry.kind !== "decal"
  )
    names.push(geometry.kind);
  return new Set(
    names
      .flatMap((name) => words(name).split(" "))
      .filter((word) => word.length > 2 && !/^\d+$/.test(word))
      .map(singular),
  );
}

// Words that begin the complement after a definite subject: "taller" in
// "tree taller", "to" in "tree to the left", "glow" in "fence glow", "next"
// in "tree next to the canoe", "s" in "tree's leaves".
const complementWord =
  /^(?:s|to|into|onto|on|in|at|with|by|from|towards?|as|so|than|next|near|nearer|beside|behind|above|below|across|between|closer|farther|further|a|an|more|less|much|very|really|too|twice|half|slightly|bit|lot|up|down|over|under|around|along|again|back|left|right|forwards?|backwards?|away|out|off|\d\w*|glow(?:s|ing)?|shine|sparkl(?:e|y|ing)|spin(?:ning)?|bounc(?:e|y|ing)|float(?:ing)?|fly(?:ing)?|sway(?:ing)?|wobble|puls(?:e|ing)|jump|dance|look|appear|seem|visible|invisible|transparent|translucent|hidden|solid|static|animated|collectible|bright(?:er)?|dark(?:er)?|light(?:er)?|dim(?:mer)?|fast(?:er)?|slow(?:er)?|high(?:er)?|low(?:er)?|long(?:er)?|deep(?:er)?|big|small|tall|short|wide|narrow|thin|thick|huge|tiny|large|massive|gigantic|soft(?:er)?|hard(?:er)?|smooth(?:er)?|rough(?:er)?|pretty|prettier|cuter?|scar(?:y|ier)|spook(?:y|ier)|happ(?:y|ier)|fluff(?:y|ier))$/;
// A noun after one of these words is not the subject's head: "tree" in
// "sundial next to tree".
const subjectBoundary =
  /^(?:to|into|onto|on|in|at|with|by|from|of|next|near|beside|behind|under|over|above|below|between|beyond|across|towards?|and|or|than|as)$/;

/**
 * How many words of a definite subject describe the node, when the
 * subject's head noun is one of the node's own words: one for "tree" in
 * "tree taller" or "tree snowy" with "Tree / default", two for "fence gate
 * blue" with "Fence / gate". Zero when the subject names something else, as
 * "observatory sundial red" does for a lantern, or when the next word names
 * another object, as "house" in "tree house" does in a world with a house.
 */
function describedWords(
  subject: string,
  nouns: ReadonlySet<string>,
  namesOtherObject: (noun: string) => boolean,
) {
  const tokens = subject.split(" ");
  for (let start = 0; start < Math.min(tokens.length, 4); start++) {
    if (subjectBoundary.test(tokens[start])) return 0;
    if (!nouns.has(singular(tokens[start]))) continue;
    let end = start + 1;
    while (end < tokens.length && nouns.has(singular(tokens[end]))) end++;
    const next = tokens[end];
    return next === undefined ||
      complementWord.test(next) ||
      materialRequest.test(next) ||
      shapeRequest.test(next) ||
      !namesOtherObject(singular(next))
      ? end - start
      : 0;
  }
  return 0;
}

// "This" or "it" can only mean the selection. With nothing selected, these
// request an object-level change, so the user is asked to pick the object
// instead of the request quietly becoming a whole-world edit.
const deicticSubject = /^(?:this|that|it)(?: one)?(?: (.*))?$/;
const worldNoun =
  /\b(?:world|scene|game|level|levels|campaign|map|island|garden|place|planet|sky|ground|water|lighting|weather|night|day|daytime|nighttime|morning|evening|sunset|sunrise|everything|all|whole|entire|environment|music|sound|mode|puzzle|platformer|race|adventure|challenge|harder|easier|fun)\b/;

const objectOnlyAction =
  /^(?:please\s+)?(?:recolou?r|colou?r|paint|tint|resize|reshape|scale|move|rotate|remove|delete|erase|duplicate|copy|clone|round|flatten|stretch|widen|shorten|enlarge|shrink)\b/i;
// A clause that adds something gives a later "it" its meaning: "Add a tower
// and paint it blue".
const createsObject =
  /^(?:please\s+)?(?:add|build|create|generate|spawn|(?:make|place|put)\s+(?:a|an|another|new|one|two|three|some|\d+))\b/i;
// Primitive kinds people call objects by, scene or not.
const objectKind =
  /^(?:tree|mushroom|platform|arch|crystal|pond|flower|rock|ramp)$/;
// Words that end the noun phrase after "a" or "an": "a farm with animals".
const phraseBoundary =
  /^(?:with|that|which|who|where|for|in|on|at|of|full|made|like|and|or|to|from|so|instead|again|please)$/;

/**
 * Whether a clause asks to change "this" or "it" as an object: "Make this a
 * giant pink mushroom", "paint it blue", "make this tree taller", "delete
 * this". "Make it night", "make this more fun", "make it a jungle" and "make
 * this a winter wonderland" are about the world. `namesObject` says whether
 * a noun names a kind of object.
 */
function needsSelectedObject(
  action: string,
  subject: string,
  namesObject: (noun: string) => boolean,
) {
  const reference = subject.match(deicticSubject);
  if (!reference) return false;
  const rest = reference[1] ?? "";
  if (!rest) return objectOnlyAction.test(action);
  if (worldNoun.test(rest)) return false;
  const [first, ...phrase] = rest.split(" ");
  const pointed = !subject.startsWith("it");
  if (first === "a" || first === "an") {
    // Only "this" or "that" turns an object into another kind of object.
    const end = phrase.findIndex((word) => phraseBoundary.test(word));
    const head = (end < 0 ? phrase : phrase.slice(0, end)).at(-1);
    return pointed && head !== undefined && namesObject(singular(head));
  }
  if (materialRequest.test(first)) return true;
  return pointed && (shapeRequest.test(first) || namesObject(singular(first)));
}

function treeIds(project: Project, id: string) {
  const groups = project.groups ?? [];
  const groupIds = new Set(groups.some((group) => group.id === id) ? [id] : []);
  for (const groupId of groupIds)
    for (const group of groups)
      if (group.parentId === groupId) groupIds.add(group.id);
  const entityIds = new Set(
    project.entities.flatMap((entity) =>
      entity.id === id || (entity.parentId && groupIds.has(entity.parentId))
        ? [entity.id]
        : [],
    ),
  );
  return { groupIds, entityIds };
}

const directEnvironment =
  /^(?:please\s+)?(?:change|set|make|adjust|recolou?r|brighten|darken|warm|cool)\s+(?:the\s+)?(sky|ground|water|lighting|palette|camera)\b/i;

/**
 * `requireSelectedObject` makes an object-level "this" or "it" with nothing
 * selected fail with code "needs-selection" instead of becoming a
 * whole-world request. The composer sets it; saved runs and reviews keep
 * their original scope.
 */
export function deriveAuthoringEditScope(
  prompt: string,
  selected: string | undefined,
  project: Project,
  {
    continuingPlan = false,
    requireSelectedObject = false,
  }: { continuingPlan?: boolean; requireSelectedObject?: boolean } = {},
): AuthoringEditScope {
  const base = { projectId: project.id, baseRevision: project.revision };
  const instruction = prompt.trim();
  const projectScope = (redesign?: true): AuthoringEditScope => {
    const scope: AuthoringEditScope = {
      ...base,
      kind: "project",
      intent: "general",
      ...(redesign && { redesign }),
    };
    baselines.set(scope, structuredClone(project));
    return scope;
  };
  if (continuingPlan) return projectScope();
  if (
    wholeWorldRequest.test(instruction) &&
    !instruction.includes("?") &&
    !worldPreservation.test(instruction)
  )
    return projectScope(true);
  if (!project.game && isGameCreationClarification(instruction))
    return projectScope();

  const nodes = [...project.entities, ...(project.groups ?? [])];
  const selection = nodes.find(({ id }) => id === selected);
  if (selected !== undefined && !selection)
    throw new AuthoringEditScopeError(
      "ambiguous-target",
      "The selected object is no longer available. Select an existing object and try again.",
    );

  const clauses = instruction
    .split(clauseBoundary)
    .map((clause) => clause.trim());
  const named = new Set<string>();
  const environmentFields = new Set<EnvironmentField>();
  const selectionTree = selected ? treeIds(project, selected) : undefined;
  const inSelection = (id: string) =>
    Boolean(
      selectionTree?.entityIds.has(id) || selectionTree?.groupIds.has(id),
    );
  const selectionNouns = selection ? ownNouns(selection) : undefined;
  const selectionNames = selection ? ownNouns(selection, true) : undefined;
  const nodeNouns = new Map<SceneNode, ReadonlySet<string>>();
  const namesSceneObject = (noun: string, outsideSelection = false) =>
    nodes.some((node) => {
      if (outsideSelection && inSelection(node.id)) return false;
      let nouns = nodeNouns.get(node);
      if (!nouns) nodeNouns.set(node, (nouns = ownNouns(node)));
      return nouns.has(noun);
    });
  let refersToSelection = false;
  let previousDirectEdit = false;
  let createdEarlier = false;
  for (const clause of clauses) {
    const action = clause.match(directEditTarget);
    const continuedTarget = previousDirectEdit && /^the\s+/i.test(clause);
    const rawSubject = action
      ? clause.slice(action[0].length)
      : previousDirectEdit
        ? clause.replace(/^the\s+/i, "")
        : "";
    const subject = words(rawSubject);
    previousDirectEdit = action !== null;
    const relative = selectedReference.test(subject);
    if (relative) refersToSelection = true;
    if (
      requireSelectedObject &&
      !selection &&
      action &&
      !createdEarlier &&
      needsSelectedObject(
        action[0],
        subject,
        (noun) => objectKind.test(noun) || namesSceneObject(noun),
      )
    )
      throw new AuthoringEditScopeError(
        "needs-selection",
        "Tap the object you mean, then send again.",
      );
    if (createsObject.test(clause) || createStandalone.test(clause))
      createdEarlier = true;
    const nameMatches = nodes.map((node) => ({
      id: node.id,
      length: matchingNameLength(subject, node),
    }));
    const longest = Math.max(0, ...nameMatches.map(({ length }) => length));
    const matches = longest
      ? nameMatches.filter(({ length }) => length === longest)
      : [];
    // The selection wins a tie it belongs to, and any name that fits it at
    // least as well: with one of two trees selected, "the tree" is that tree.
    const matchedWords = longest
      ? subject.slice(0, longest).split(" ").length
      : 0;
    // Against another object's own name only the selection's label counts:
    // "the rock" is the object called Rock, not a lantern shaped as a rock.
    const otherMatch = matches.length === 1 && !inSelection(matches[0].id);
    const described =
      selectionNouns && selectionNames && subject && !relative
        ? describedWords(
            subject,
            otherMatch ? selectionNames : selectionNouns,
            (noun) => namesSceneObject(noun, true),
          )
        : 0;
    let target: string | undefined;
    if (
      matches.length === 1 &&
      (inSelection(matches[0].id) || described < matchedWords)
    )
      target = matches[0].id;
    else if (
      selection &&
      ((matches.length > 1 && matches.some(({ id }) => inSelection(id))) ||
        (described > 0 && described >= matchedWords))
    )
      target = selection.id;
    else if (matches.length > 1)
      throw new AuthoringEditScopeError(
        "ambiguous-target",
        selection
          ? "More than one object matches the request. Select the exact object and try again."
          : `More than one object is called “${subject.slice(0, longest)}”. Tap the one you mean, then send again.`,
        matches.map(({ id }) => id),
      );
    if (target) named.add(target);
    const field = clause.match(directEnvironment)?.[1]?.toLowerCase() as
      EnvironmentField | undefined;
    if (field && !target) environmentFields.add(field);
    if (
      selection &&
      (action?.[1] || continuedTarget || /^["“]/.test(rawSubject)) &&
      !target &&
      !field &&
      !relative &&
      subject &&
      !worldSubject.test(subject) &&
      !isSelectedDetail(subject, selection)
    )
      throw new AuthoringEditScopeError(
        "ambiguous-target",
        "The named object could not be found. Select an existing object or name a part of the selection.",
      );
  }
  if (named.size > 1)
    throw new AuthoringEditScopeError(
      "ambiguous-target",
      "The request names multiple objects. Select one object to edit.",
    );
  const namedTarget = [...named][0];
  const targetId = namedTarget ?? selected;
  if (targetId === undefined) return projectScope();
  if (selected && namedTarget && refersToSelection) {
    const selection = treeIds(project, selected);
    if (
      !selection.entityIds.has(namedTarget) &&
      !selection.groupIds.has(namedTarget)
    )
      throw new AuthoringEditScopeError(
        "ambiguous-target",
        "The request refers to the selection and names another object. Select one object to edit.",
      );
  }
  const { groupIds, entityIds } = treeIds(project, targetId);

  // Identify bounded intent from affirmative edit clauses, never incidental
  // color words in requests to build or reshape an object.
  const preserve =
    preserveShape.test(instruction) || appearanceOnly.test(instruction);
  const descriptiveClauses = clauses.filter(
    (clause) => !preservingClause.test(clause),
  );
  const hasExistingEdit = descriptiveClauses.some(
    (clause) => directEditTarget.test(clause) && !createStandalone.test(clause),
  );
  const standaloneClauses = descriptiveClauses.filter(
    (clause) =>
      createStandalone.test(clause) &&
      !addOutcomeTrigger.test(clause) &&
      !attachToSelection.test(clause.replace(/\bnext to\b/gi, "near")) &&
      (nextToSelection.test(clause) ||
        (hasExistingEdit && !addPart.test(clause))),
  );
  const existingEditClauses = descriptiveClauses.filter(
    (clause) => !standaloneClauses.includes(clause),
  );
  if (standaloneClauses.length && !hasExistingEdit) {
    entityIds.clear();
    groupIds.clear();
  }
  const material = descriptiveClauses.some(
    (clause) =>
      directMaterialAction.test(clause) ||
      (materialAction.test(clause) && materialRequest.test(clause)),
  );
  const shape = descriptiveClauses.some(
    (clause) =>
      !directMaterialAction.test(clause) &&
      (shapeRequest.test(clause) || newIdentity.test(clause)),
  );
  const intent =
    preserve || (material && !shape)
      ? "material"
      : shape && !material
        ? "geometry"
        : "general";
  const removalIds = new Set<string>();
  for (const clause of descriptiveClauses) {
    const removal = clause.match(removeTarget)?.[0];
    if (!removal || intent === "material") continue;
    const subject = words(clause.slice(removal.length));
    for (const node of nodes)
      if (
        (entityIds.has(node.id) || groupIds.has(node.id)) &&
        matchingNameLength(subject, node) > 0
      )
        removalIds.add(node.id);
    if (/^(?:this|it|selected)(?:\s|$)/.test(subject)) removalIds.add(targetId);
  }
  for (const id of removalIds) {
    if (!groupIds.has(id)) continue;
    const descendants = treeIds(project, id);
    for (const descendant of descendants.entityIds) removalIds.add(descendant);
    for (const descendant of descendants.groupIds) removalIds.add(descendant);
  }
  const sharedGeometryIds = new Set(
    (project.campaign?.sharedModels ?? []).flatMap(({ source, instances }) =>
      [source, ...instances].flatMap(({ levelId, entityId }) =>
        levelId === project.campaign?.manifest.startLevelId ? [entityId] : [],
      ),
    ),
  );
  const gameActions = new Set<ScopedGameAction>();
  const gameOutcomes = new Set<GameOutcome>();
  const target = nodes.find(({ id }) => id === targetId)!;
  for (const clause of descriptiveClauses) {
    const request = clause.match(addOutcomeTrigger);
    if (!request) continue;
    const qualifier = clause.slice(request[0].length).trim();
    if (qualifier) {
      const owner = words(
        qualifier.match(/^(?:on|to|for)\s+(.+)$/i)?.[1] ?? "",
      );
      const namedOwner = owner.replace(/^the\s+/, "");
      if (
        !owner ||
        (!/^(?:(?:this|the selected)(?: (?:object|model|entity))?|it)$/.test(
          owner,
        ) &&
          matchingNameLength(namedOwner, target) !== namedOwner.length)
      )
        continue;
    }
    gameOutcomes.add(
      /^(?:loss|lose|defeat)$/i.test(request[1]) ? "lose" : "win",
    );
  }
  // A request about how the object moves may change its behavior and its
  // own motion in the game program, whatever else the request changes.
  const allowBehavior = requestsBehavior(instruction);
  if (allowBehavior) for (const type of motionActions) gameActions.add(type);
  if (intent !== "material") {
    if (
      descriptiveClauses.some((clause) =>
        /\b(?:award|grant|give|earn|increase|reduce|change|set)\b[^.!?]{0,45}\b(?:points|score)\b/i.test(
          clause,
        ),
      )
    )
      gameActions.add("add_score");
    if (
      descriptiveClauses.some((clause) =>
        /\b(?:animate|animation|move along|motion path)\b/i.test(clause),
      )
    ) {
      gameActions.add("animate_transform");
      gameActions.add("move_path");
    }
  }
  const scope: AuthoringEditScope = {
    ...base,
    kind: "selected",
    intent,
    selectedId: selected ?? targetId,
    targetId,
    entityIds,
    groupIds,
    removalIds,
    allowParts:
      intent !== "material" &&
      named.size <= 1 &&
      existingEditClauses.some((clause) => addPart.test(clause)),
    allowStandaloneAdditions: standaloneClauses.length > 0,
    allowDuplicate: intent !== "material" && duplicateRequest.test(instruction),
    allowDecals:
      intent !== "material" &&
      descriptiveClauses.some((clause) => decalRequest.test(clause)),
    allowBehavior,
    allowCollider:
      intent !== "material" &&
      descriptiveClauses.some((clause) =>
        /\b(?:collider|collision)\b/i.test(clause),
      ),
    gameActions,
    gameOutcomes,
    environmentFields,
    sharedGeometryIds,
  };
  baselines.set(scope, structuredClone(project));
  return scope;
}

export function assertAuthoringEditBase(
  scope: AuthoringEditScope,
  current: Project,
) {
  const { messages: _currentMessages, ...currentScene } = current;
  const { messages: _baselineMessages, ...baselineScene } = baselineFor(scope);
  if (!sameValue(currentScene, baselineScene)) staleBase();
}

function assertRevision(scope: AuthoringEditScope, current: Project) {
  if (current.id !== scope.projectId || current.revision < scope.baseRevision)
    staleBase();
  if (scope.kind === "selected" && current.revision === scope.baseRevision)
    assertAuthoringEditBase(scope, current);
}

function geometryShape(
  geometry:
    Extract<ModelCommand, { type: "set_geometry" }>["geometry"] | undefined,
): unknown {
  if (!geometry) return geometry;
  if (geometry.kind === "asset") {
    const { tint: _tint, partEdits, ...shape } = geometry;
    const transforms = partEdits
      ?.filter(catalogPartHasTransform)
      .map(({ tint: _partTint, ...transform }) => transform);
    return {
      ...shape,
      ...(transforms?.length ? { partEdits: transforms } : {}),
    };
  }
  const { tint: _tint, ...shape } = geometry;
  if ("parts" in shape && shape.parts)
    return {
      ...shape,
      parts: shape.parts.map(
        ({
          color: _color,
          roughness: _roughness,
          metalness: _metalness,
          ...part
        }) => part,
      ),
    };
  return shape;
}

function materialInvariant(entity: Entity, allowBehavior: boolean) {
  const {
    behavior,
    color: _color,
    materialRole: _material,
    surface: _surface,
    surfaceSlots: _slots,
    geometrySourceId: _source,
    geometry,
    light,
    ...rest
  } = entity;
  return {
    ...rest,
    behavior: allowBehavior ? undefined : behavior,
    geometry: geometryShape(geometry),
    light: light
      ? { intensity: light.intensity, distance: light.distance }
      : undefined,
  };
}

function decalTarget(entity: Entity | undefined) {
  return entity?.geometry?.kind === "decal"
    ? entity.geometry.targetId
    : undefined;
}

function allowedParent(
  parentId: string | null | undefined,
  originalParent: string | null | undefined,
  writableGroups: ReadonlySet<string>,
) {
  return (
    (parentId ?? null) === (originalParent ?? null) ||
    (parentId != null && writableGroups.has(parentId))
  );
}

function ownership(scope: Selection, baseline: Project, current: Project) {
  const baselineGroups = new Map(
    (baseline.groups ?? []).map((group) => [group.id, group]),
  );
  const baselineEntities = new Map(
    baseline.entities.map((entity) => [entity.id, entity]),
  );
  const target =
    baselineGroups.get(scope.targetId) ?? baselineEntities.get(scope.targetId)!;
  const additions = (current.groups ?? []).filter(
    ({ id }) => !baselineGroups.has(id) && !baselineEntities.has(id),
  );
  const standaloneGroups = new Set<string>();
  if (scope.allowStandaloneAdditions) {
    for (const group of additions)
      if (!group.parentId) standaloneGroups.add(group.id);
    for (const id of standaloneGroups)
      for (const group of additions)
        if (group.parentId === id) standaloneGroups.add(group.id);
  }
  const modelGroups = new Set(scope.groupIds);
  const wrappers = new Set<string>();
  if (scope.allowParts) {
    if (!scope.groupIds.size) {
      for (const { id, parentId } of additions)
        if (
          !standaloneGroups.has(id) &&
          (parentId ?? null) === (target.parentId ?? null)
        ) {
          wrappers.add(id);
          modelGroups.add(id);
        }
    }
    for (const id of modelGroups)
      for (const group of additions)
        if (group.parentId === id) modelGroups.add(group.id);
  }
  const writableGroups = new Set([...modelGroups, ...standaloneGroups]);
  const canPlaceNew = (parentId: string | null | undefined) =>
    parentId
      ? standaloneGroups.has(parentId) ||
        (scope.allowParts && modelGroups.has(parentId))
      : scope.allowStandaloneAdditions;
  const ownedReceiver = (id: string) =>
    scope.entityIds.has(id) ||
    current.entities.some(
      (entity) =>
        entity.id === id &&
        !baselineEntities.has(id) &&
        !baselineGroups.has(id) &&
        canPlaceNew(entity.parentId),
    );
  // A new object the request added beside the edit, not a part of it.
  const standaloneAddition = (id: string) => {
    if (
      !scope.allowStandaloneAdditions ||
      baselineEntities.has(id) ||
      baselineGroups.has(id)
    )
      return false;
    const entity = current.entities.find((candidate) => candidate.id === id);
    return Boolean(
      entity && (!entity.parentId || standaloneGroups.has(entity.parentId)),
    );
  };
  const writableEntity = (id: string) => {
    if (scope.entityIds.has(id)) return true;
    const previous = baselineEntities.get(id);
    const entity = current.entities.find((candidate) => candidate.id === id);
    const attachedTo = decalTarget(previous ?? entity);
    if (attachedTo && scope.allowDecals && ownedReceiver(attachedTo))
      return true;
    if (!entity || previous || baselineGroups.has(id)) return false;
    return scope.allowDuplicate || canPlaceNew(entity.parentId);
  };
  return {
    baselineGroups,
    baselineEntities,
    target,
    modelGroups,
    writableGroups,
    canPlaceNew,
    standaloneAddition,
    writableEntity,
    ownedReceiver,
    wrappers,
  };
}

function environmentAllowed(
  scope: Selection,
  before: Project["environment"],
  after: Project["environment"],
) {
  if (sameValue(before, after)) return true;
  const { artDirection: oldArt = {}, ...oldColors } = before;
  const { artDirection: newArt = {}, ...newColors } = after;
  return (
    (["sky", "ground", "water"] as const).every(
      (key) =>
        scope.environmentFields.has(key) ||
        sameValue(oldColors[key], newColors[key]),
    ) &&
    (["lighting", "palette", "camera"] as const).every(
      (key) =>
        scope.environmentFields.has(key) || sameValue(oldArt[key], newArt[key]),
    ) &&
    sameValue(oldArt.feedback, newArt.feedback)
  );
}

function permitsRuleEdit(scope: Selection, before: GameRule, after: GameRule) {
  if (sameValue(before, after)) return true;
  const { actions: oldActions, ...oldRule } = before;
  const { actions: newActions, ...newRule } = after;
  if (!sameValue(oldRule, newRule) || oldActions.length !== newActions.length)
    return false;
  const trigger = before.trigger;
  const targetIds =
    "entityId" in trigger
      ? [trigger.entityId]
      : trigger.type === "object-contact"
        ? [trigger.firstId, trigger.secondId]
        : [];
  const selectedTrigger =
    targetIds.length > 0 && targetIds.every((id) => scope.entityIds.has(id));

  return oldActions.every((action, index) => {
    const next = newActions[index];
    if (sameValue(action, next)) return true;
    if (action.type !== next.type || !scope.gameActions.has(next.type))
      return false;
    const sameSelectedEntity =
      "entityId" in next &&
      "entityId" in action &&
      next.entityId === action.entityId &&
      scope.entityIds.has(next.entityId);
    // A shared rule, such as one start rule that moves every platform, may
    // change only the selected object's own motion.
    if (!selectedTrigger)
      return (
        scope.allowBehavior &&
        motionActions.has(next.type) &&
        sameSelectedEntity
      );
    return !("entityId" in next) || sameSelectedEntity;
  });
}

/** A new rule that only sets the selected objects' own motion. */
function selectedMotionRule(scope: Selection, rule: GameRule) {
  const { trigger, conditions, actions } = rule;
  return (
    scope.allowBehavior &&
    (trigger.type === "start" ||
      ("entityId" in trigger && scope.entityIds.has(trigger.entityId))) &&
    !conditions.length &&
    actions.length > 0 &&
    actions.every(
      (action) =>
        motionActions.has(action.type) &&
        "entityId" in action &&
        scope.entityIds.has(action.entityId),
    )
  );
}

/** Counters a rule's actions add to, keyed "score" or "variable:<name>". */
type CounterGains = Map<string, number>;

/**
 * A new rule for a new standalone object that only adds to the game's own
 * counters, like the existing crystals' collect rules: "add two more
 * crystals". It returns what the rule adds, or undefined.
 */
function additionRuleGains(
  rule: GameRule,
  variables: ReadonlySet<string>,
  standaloneAddition: (id: string) => boolean,
): CounterGains | undefined {
  const { trigger, conditions, actions } = rule;
  if (
    !("entityId" in trigger) ||
    !standaloneAddition(trigger.entityId) ||
    conditions.length ||
    !actions.length
  )
    return undefined;
  const gains: CounterGains = new Map();
  for (const action of actions) {
    const gain =
      action.type === "add_score"
        ? { counter: "score", amount: action.amount }
        : action.type === "add_variable" && variables.has(action.name)
          ? { counter: `variable:${action.name}`, amount: action.amount }
          : undefined;
    if (!gain || !(gain.amount > 0)) return undefined;
    gains.set(gain.counter, (gains.get(gain.counter) ?? 0) + gain.amount);
  }
  return gains;
}

/**
 * An existing count goal, such as "crystals >= 5", raised by exactly what
 * the new objects add, so they count toward it.
 */
function permitsGoalRaise(
  before: GameRule,
  after: GameRule,
  gains: CounterGains,
) {
  const { conditions: oldConditions, ...oldRule } = before;
  const { conditions: newConditions, ...newRule } = after;
  return (
    gains.size > 0 &&
    sameValue(oldRule, newRule) &&
    oldConditions.length === newConditions.length &&
    oldConditions.every((condition, index) => {
      const next = newConditions[index];
      if (sameValue(condition, next)) return true;
      const { value: oldValue, ...oldShape } = condition;
      const { value: newValue, ...newShape } = next;
      const { operand } = condition;
      const counter =
        operand.type === "score"
          ? "score"
          : operand.type === "variable"
            ? `variable:${operand.name}`
            : undefined;
      return (
        counter !== undefined &&
        (condition.comparison === "gte" ||
          condition.comparison === "gt" ||
          condition.comparison === "eq") &&
        sameValue(oldShape, newShape) &&
        typeof oldValue === "number" &&
        typeof newValue === "number" &&
        newValue - oldValue === gains.get(counter)
      );
    })
  );
}

const countWords = [
  "zero",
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
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
];
const countToken = new RegExp(`\\b(\\d+|${countWords.join("|")})\\b`, "i");
const countValue = (token: string) =>
  /^\d+$/.test(token) ? Number(token) : countWords.indexOf(token.toLowerCase());

/**
 * Instructions may change only in a count that rose by what the new
 * objects add: "collect all five crystals" becomes "collect all seven".
 */
function instructionsAllowed(
  before: string | undefined,
  after: string | undefined,
  gains: CounterGains,
) {
  if (before === after) return true;
  if (before === undefined || after === undefined || !gains.size) return false;
  const raises = new Set(gains.values());
  // Splitting on a capture group alternates text and counts.
  const oldParts = before.split(countToken);
  const newParts = after.split(countToken);
  return (
    oldParts.length === newParts.length &&
    oldParts.every((part, index) => {
      const next = newParts[index];
      if (index % 2 === 0 || part === next) return part === next;
      return raises.has(countValue(next) - countValue(part));
    })
  );
}

function gameAllowed(
  scope: Selection,
  before: Project["game"],
  after: Project["game"],
  standaloneAddition: (id: string) => boolean,
) {
  if (sameValue(before, after)) return true;
  if (!after || (!before && !after.rules.length)) return false;
  const original = before ?? { variables: [], rules: [] };
  const invariant = ({
    physics,
    rules: _rules,
    instructions: _instructions,
    ...program
  }: GameProgram) => ({
    ...program,
    physics:
      physics && scope.allowCollider
        ? {
            ...physics,
            bodies: physics.bodies.map((body) => {
              if (!scope.entityIds.has(body.id) || !body.collider) return body;
              const { collider, ...fixed } = body;
              return {
                ...fixed,
                collider: {
                  shape: collider.shape,
                  friction: collider.friction,
                },
              };
            }),
          }
        : physics,
  });
  // Existing rules keep their order; new rules may sit between them, as a
  // new crystal's collect rule sits beside the other collect rules.
  const originalIds = new Set(original.rules.map(({ id }) => id));
  const kept = after.rules.filter(({ id }) => originalIds.has(id));
  const added = after.rules.filter(({ id }) => !originalIds.has(id));
  if (
    !sameValue(invariant(original), invariant(after)) ||
    kept.length !== original.rules.length ||
    !kept.every(({ id }, index) => id === original.rules[index].id)
  )
    return false;

  // What new objects' own rules add to the game's counters. A world
  // without a game program cannot gain one this way.
  const variables = new Set(original.variables.map(({ name }) => name));
  const gains: CounterGains = new Map();
  const additionRules = new Set<GameRule>();
  if (before)
    for (const rule of added) {
      const ruleGains = additionRuleGains(rule, variables, standaloneAddition);
      if (!ruleGains) continue;
      additionRules.add(rule);
      for (const [counter, amount] of ruleGains)
        gains.set(counter, (gains.get(counter) ?? 0) + amount);
    }
  if (
    !instructionsAllowed(original.instructions, after.instructions, gains) ||
    !original.rules.every(
      (rule, index) =>
        permitsRuleEdit(scope, rule, kept[index]) ||
        permitsGoalRaise(rule, kept[index], gains),
    )
  )
    return false;

  // New terminal rules must follow an interaction with the exact target.
  const remaining = new Set(scope.gameOutcomes);
  return added.every((rule) => {
    if (additionRules.has(rule) || selectedMotionRule(scope, rule)) return true;
    const { trigger, actions, conditions } = rule;
    const outcome = actions[0]?.type;
    return (
      scope.entityIds.has(scope.targetId) &&
      "entityId" in trigger &&
      trigger.entityId === scope.targetId &&
      !conditions.length &&
      actions.length === 1 &&
      (outcome === "win" || outcome === "lose") &&
      remaining.delete(outcome)
    );
  });
}

export function assertAuthoringEditCommand(
  scope: AuthoringEditScope,
  working: Project,
  command: ModelCommand,
) {
  assertRevision(scope, working);
  if (scope.kind === "project") return;
  const baseline = baselineFor(scope);
  const owned = ownership(scope, baseline, working);
  const isFresh = (id: string) =>
    !owned.baselineEntities.has(id) && !owned.baselineGroups.has(id);
  const parentFor = (id: string) =>
    (owned.baselineGroups.get(id) ?? owned.baselineEntities.get(id))?.parentId;
  const linkedGeometry = (id: string) => {
    if (
      scope.sharedGeometryIds.has(id) ||
      working.entities.some(
        (entity) =>
          entity.geometrySourceId === id && !owned.writableEntity(entity.id),
      )
    )
      outsideScope(
        "This object shares geometry outside the selection. Make the object independent before editing its shape or color.",
      );
  };
  switch (command.type) {
    case "commit_revision":
      return;
    case "set_game":
      if (
        !gameAllowed(
          scope,
          baseline.game,
          command.game ?? undefined,
          owned.standaloneAddition,
        )
      )
        outsideScope(
          "This selected edit tried to change the world’s game rules.",
        );
      return;
    case "set_environment": {
      const { sky, ground, water, artDirection } = command;
      const next = {
        ...working.environment,
        sky: sky ?? working.environment.sky,
        ground: ground ?? working.environment.ground,
        water: water ?? working.environment.water,
        artDirection: applyArtDirectionPatch(
          working.environment.artDirection,
          artDirection,
        ),
      };
      if (!environmentAllowed(scope, baseline.environment, next))
        outsideScope(
          "This selected edit tried to change the world’s environment.",
        );
      return;
    }
    case "record_interaction_prefab":
    case "patch_game_module":
    case "set_grid_spawn":
    case "build_grid_layout":
    case "build_level_layout":
    case "revise_level_zone":
      outsideScope(
        "This selected edit tried to change a game or layout outside the selection.",
      );
    case "reserve_entity":
      if (
        !isFresh(command.entity.id) ||
        !owned.canPlaceNew(command.entity.parentId)
      )
        outsideScope("New parts must belong to the selected model.");
      return;
    case "create_group": {
      const { id, parentId } = command.group;
      const wrapper =
        scope.allowParts &&
        !scope.groupIds.size &&
        !owned.wrappers.size &&
        (parentId ?? null) === (owned.target.parentId ?? null);
      if (!isFresh(id) || (!wrapper && !owned.canPlaceNew(parentId)))
        outsideScope("New groups must belong to the selected model.");
      return;
    }
    case "duplicate_entity":
      if (
        !scope.allowDuplicate ||
        !isFresh(command.id) ||
        !owned.writableEntity(command.sourceId) ||
        !allowedParent(
          command.parentId ?? parentFor(command.sourceId),
          parentFor(command.sourceId),
          owned.writableGroups,
        )
      )
        outsideScope(
          "This selected edit did not authorize a copy in that location.",
        );
      return;
    case "set_surface_decal": {
      const target = decalTarget(owned.baselineEntities.get(command.id));
      const selectedDecal =
        scope.entityIds.has(command.id) && target === command.targetId;
      if (
        !scope.allowDecals ||
        (!selectedDecal &&
          (!owned.ownedReceiver(command.targetId) ||
            (!isFresh(command.id) && target !== command.targetId)))
      )
        outsideScope("Place the decal on the selected object.");
      return;
    }
    default:
      break;
  }
  const id = command.type === "align_anchors" ? command.source.id : command.id;
  if (!owned.writableEntity(id) && !owned.writableGroups.has(id))
    outsideScope();
  if (scope.intent === "material" && !isFresh(id)) {
    const current = working.entities.find((entity) => entity.id === id);
    const materialGeometry =
      command.type === "set_geometry" &&
      sameValue(
        geometryShape(current?.geometry),
        geometryShape(command.geometry),
      );
    const materialLight =
      command.type === "set_light" &&
      current?.light &&
      command.light &&
      current.light.intensity === command.light.intensity &&
      current.light.distance === command.light.distance;
    const materialCatalogPart =
      command.type === "set_catalog_part" &&
      (command.edit
        ? !catalogPartHasTransform(command.edit)
        : current?.geometry?.kind === "asset" &&
          !catalogPartHasTransform(
            current.geometry.partEdits?.find(
              ({ partId }) => partId === command.partId,
            ),
          ));
    if (
      !materialGeometry &&
      !materialLight &&
      !materialCatalogPart &&
      command.type !== "set_material" &&
      command.type !== "set_surface" &&
      command.type !== "make_instance_unique" &&
      // Checked below with its own explanation.
      command.type !== "set_behavior"
    )
      outsideScope(
        "This material edit tried to change the selected object’s shape or behavior.",
      );
  }
  if (
    command.type === "set_geometry" ||
    command.type === "set_catalog_part" ||
    command.type === "make_instance_unique" ||
    (command.type === "set_material" && command.color !== undefined)
  )
    linkedGeometry(id);
  if (
    (command.type === "remove_entity" || command.type === "remove_group") &&
    !scope.removalIds.has(id)
  )
    outsideScope(
      "Removing an existing object requires an explicit removal request.",
    );
  if (
    command.type === "set_parent" &&
    !allowedParent(
      command.parentId,
      parentFor(id),
      isFresh(id) ? owned.writableGroups : owned.modelGroups,
    )
  )
    outsideScope(
      "This edit tried to move the selection to an unrelated group.",
    );
  if (
    command.type === "set_behavior" &&
    !isFresh(id) &&
    !scope.allowBehavior &&
    !sameValue(command.behavior, owned.baselineEntities.get(id)?.behavior)
  )
    throw new UnrequestedBehaviorError(scope.intent);
}

export function assertAuthoringEditResult(
  scope: AuthoringEditScope,
  candidate: Project,
  { final = false } = {},
) {
  assertRevision(scope, candidate);
  if (scope.kind === "project") return;
  const baseline = baselineFor(scope);
  if (!environmentAllowed(scope, baseline.environment, candidate.environment))
    outsideScope("This selected edit tried to change the world’s environment.");
  const owned = ownership(scope, baseline, candidate);
  if (
    !gameAllowed(
      scope,
      baseline.game,
      candidate.game,
      owned.standaloneAddition,
    )
  )
    outsideScope("This selected edit tried to change the world’s game rules.");
  if (
    candidate.title !== baseline.title ||
    candidate.seed !== baseline.seed ||
    !sameValue(baseline.levelLayouts, candidate.levelLayouts) ||
    !sameValue(baseline.interactionPrefabs, candidate.interactionPrefabs) ||
    !sameValue(baseline.campaign, candidate.campaign)
  )
    outsideScope(
      "This selected edit tried to change a saved world layout or campaign.",
    );
  const entities = new Map(
    candidate.entities.map((entity) => [entity.id, entity]),
  );
  const groups = new Map(
    (candidate.groups ?? []).map((group) => [group.id, group]),
  );
  for (const previous of baseline.entities) {
    const entity = entities.get(previous.id);
    if (sameValue(previous, entity)) continue;
    const receiver = decalTarget(previous);
    if (
      !entity &&
      (scope.removalIds.has(previous.id) ||
        (receiver && scope.removalIds.has(receiver)))
    )
      continue;
    if (!entity || !owned.writableEntity(previous.id)) outsideScope();
    if (!scope.allowBehavior && !sameValue(previous.behavior, entity.behavior))
      throw new UnrequestedBehaviorError(scope.intent);
    if (
      scope.intent === "material" &&
      !sameValue(
        materialInvariant(previous, scope.allowBehavior),
        materialInvariant(entity, scope.allowBehavior),
      )
    )
      outsideScope(
        "This material edit tried to change the selected object’s shape or behavior.",
      );
    if (
      previous.geometrySourceId !== entity.geometrySourceId &&
      entity.geometrySourceId !== undefined
    )
      outsideScope(
        "This edit tried to link an existing object to another model.",
      );
    if (!allowedParent(entity.parentId, previous.parentId, owned.modelGroups))
      outsideScope(
        "This edit tried to move the selection to an unrelated group.",
      );
    if (receiver && receiver !== decalTarget(entity))
      outsideScope("This edit tried to move a decal to a different receiver.");
    if (
      scope.sharedGeometryIds.has(previous.id) &&
      !sameValue(previous.geometry, entity.geometry)
    )
      outsideScope("This object shares its geometry across campaign levels.");
    if (final && entity.stage !== "ready")
      outsideScope(
        "The selected model needs to finish before this edit can be saved.",
      );
  }
  for (const previous of baseline.groups ?? []) {
    const group = groups.get(previous.id);
    if (
      sameValue(previous, group) ||
      (!group && scope.removalIds.has(previous.id))
    )
      continue;
    if (
      !group ||
      !scope.groupIds.has(previous.id) ||
      scope.intent === "material" ||
      !allowedParent(group.parentId, previous.parentId, owned.modelGroups)
    )
      outsideScope();
  }
  for (const entity of candidate.entities) {
    if (owned.baselineEntities.has(entity.id)) continue;
    if (
      !owned.writableEntity(entity.id) ||
      owned.baselineGroups.has(entity.id) ||
      (final && entity.stage !== "ready")
    )
      outsideScope(
        "A new part falls outside the selected model or is unfinished.",
      );
  }
  for (const group of groups.values()) {
    if (owned.baselineGroups.has(group.id)) continue;
    if (!owned.writableGroups.has(group.id))
      outsideScope("A new group falls outside the selected model.");
  }
  if (owned.wrappers.size > 1)
    outsideScope("The replacement created multiple separate model groups.");
  if (final && owned.wrappers.size) {
    let parentId = entities.get(scope.targetId)?.parentId;
    const visited = new Set<string>();
    while (
      parentId &&
      !owned.wrappers.has(parentId) &&
      !visited.has(parentId)
    ) {
      visited.add(parentId);
      parentId = groups.get(parentId)?.parentId;
    }
    if (!parentId || !owned.wrappers.has(parentId))
      outsideScope(
        "The replacement parts need to be attached to the selected model before saving.",
      );
  }
}
