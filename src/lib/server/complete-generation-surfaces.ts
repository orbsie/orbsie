import {
  geometryMaterialSlotIds,
  type Entity,
  type ModelCommand,
  type Project,
} from "../protocol";
import { surfaceFinishMentions, surfaceWords } from "../surface-materials";

const MAX_AUTOMATIC_SURFACES = 12;
const plainFinish =
  /\b(?:plain|untextured|texture[- ]free|flat[- ]shad(?:ed|ing)|solid colou?rs? only|colou?r only|(?:without|no) (?:any |surface )?(?:textures?|surface materials?|patterns?)|(?:remove|clear|skip|avoid) (?:all |the |any )?(?:surface finishes|surface materials|textures?))\b/i;
const negation = /\b(?:no|not|never|without|avoid|exclude|don't|do not)\b/i;
const marker =
  /\b(?:portal|spawn|exit|collectibles?|pick ?ups?|tokens?|coins?|gems?|crystals?|markers?|checkpoints?|hazards?|objectives?|goals?|finish line)\b/;
const authoredEffect =
  /\b(?:glass|transparent|translucent|glowing|emissive|neon|holograms?|wireframe)\b/;
const finishEdit =
  /\b(?:apply|change|coat|cover|give|make|paint|refinish|replace|resurface|set|switch|texture|use|wrap)\b/i;
const selectedFinish =
  /\b(?:(?:its|this (?:part|object)'s|(?:the )?selected (?:part|object)'s) (?:surface|finish|texture|material)|(?:change|coat|cover|give|make|paint|refinish|resurface|texture|wrap) (?:it|this (?:part|object)|the selected (?:part|object)))\b/i;
const finishAction =
  /\b(?:textures?|finishes?|materials?|coat|refinish|resurface|wrap)\b/i;
const structuralFinishes: [RegExp, string][] = [
  [
    /\b(?:girders?|lattice (?:braces?|frames?|struts?)|trusses?|rivets?)\b/,
    "cast-iron-skin",
  ],
  [
    /\b(?:foundation slabs?|footings?|pavements?|retaining walls?)\b/,
    "smooth-concrete-screed",
  ],
  [
    /\b(?:bench slats?|deck boards?|floorboards?|stair treads?|fence posts?)\b/,
    "white-oak-grain",
  ],
  [/\b(?:boulders?|bedrock|rock faces?|cliff faces?)\b/, "split-slate"],
  [/\b(?:forest floor|mossy ground)\b/, "mossy-forest-floor"],
];
const linkingWords = new Set([
  "a",
  "an",
  "and",
  "build",
  "create",
  "for",
  "from",
  "in",
  "it",
  "make",
  "of",
  "on",
  "the",
  "to",
  "use",
  "with",
  "piece",
  "part",
  "material",
  "surface",
  "finish",
  "texture",
  "shape",
  "object",
  "main",
  "detail",
  "large",
  "small",
  "upper",
  "lower",
]);

type SurfaceCommand = Extract<ModelCommand, { type: "set_surface" }>;
type Candidate = {
  command: SurfaceCommand;
  priority: number;
  batch: string;
  repeatedGridRole?: boolean;
};

function describeFinish(text: string) {
  const words = surfaceWords(text);
  const finishes = new Set<string>();
  const subjects = new Set<string>();
  let next = 0;
  const addSubjects = (end: number) => {
    for (; next < end; next++) {
      const word = words[next].replace(/([^s])s$/, "$1");
      if (word.length >= 3 && /^[a-z]+$/.test(word) && !linkingWords.has(word))
        subjects.add(word);
    }
  };
  for (const { material, start, end } of surfaceFinishMentions(words)) {
    addSubjects(start);
    next = end;
    // “Sand-colored” or “bronze tone” describes a color, not a finish.
    if (!/^(?:colou?r|colou?red|tone|toned|hue)$/.test(words[end] ?? ""))
      finishes.add(material.id);
  }
  addSubjects(words.length);
  return { finishes, subjects };
}

function canApplyWholeSurface(entity: Entity) {
  const { geometry } = entity;
  if (geometry?.kind === "generated")
    return (
      "backend" in geometry.job && geometry.job.backend === "browser-manifold"
    );
  // Other built-ins have colored sub-parts (for example, platform tops, arch
  // finials and tree canopies). A whole-object map would erase that contrast.
  if (geometry?.kind !== "custom" && geometry?.kind !== "rock") return false;
  const colors = new Set(
    geometry.parts?.map(({ color }) => color.toLowerCase()),
  );
  if (geometry.kind === "custom") return colors.size === 1;
  colors.add(entity.color.toLowerCase());
  return colors.size === 1;
}

/** Complete finishes on the validated draft just before the final commit. */
export function completeGenerationSurfaces({
  baseline,
  draft,
  prompt,
  selected,
  scopedToSelected,
  surfaceSlotEditing,
  uniformProcedural,
  explicitSurfaces,
  gridLayouts,
  availableCommands,
}: {
  baseline: Project;
  draft: Project;
  prompt: string;
  selected?: string;
  scopedToSelected: boolean;
  surfaceSlotEditing: boolean;
  uniformProcedural: ReadonlySet<string>;
  explicitSurfaces: ReadonlySet<string>;
  gridLayouts: ReadonlySet<string>;
  availableCommands: number;
}): SurfaceCommand[] {
  if (availableCommands <= 0 || plainFinish.test(prompt)) return [];
  const clauses = prompt
    .split(/[\n,;!?]|\.(?:\s|$)|\b(?:and|but|then)\b/i)
    .flatMap((clause) => {
      const sections = clause.split(/\bwith\b/i);
      return sections.length > 1 &&
        sections.every((section) => describeFinish(section).finishes.size)
        ? sections
        : [clause];
    });
  const promptFinishes = clauses.map(describeFinish);
  // An explicit exclusion takes precedence over speculative completion.
  if (
    promptFinishes.some(
      ({ finishes }, index) => finishes.size && negation.test(clauses[index]),
    )
  )
    return [];

  const existing = new Set(baseline.entities.map(({ id }) => id));
  const requestedEdits = new Map<string, Set<string>>();
  promptFinishes.forEach(({ finishes, subjects }, index) => {
    const clause = clauses[index];
    if (finishes.size !== 1 || !finishEdit.test(clause)) return;
    const named = baseline.entities.filter(({ label }) => {
      const { subjects: name } = describeFinish(label);
      return name.size > 0 && [...name].every((word) => subjects.has(word));
    });
    const target =
      named.length === 1 &&
      (finishAction.test(clause) ||
        (named[0].id === selected &&
          !/\b(?:build|create|make) (?:a|an)\b/i.test(clause)))
        ? named[0].id
        : !named.length && selected && selectedFinish.test(clause)
          ? selected
          : undefined;
    if (target && (!scopedToSelected || target === selected)) {
      const choices = requestedEdits.get(target) ?? new Set();
      choices.add([...finishes][0]);
      requestedEdits.set(target, choices);
    }
  });
  const protectedGameplay = new Set<string>();
  for (const { trigger, actions } of draft.game?.rules ?? []) {
    if (
      trigger.type === "collect" ||
      (trigger.type === "collision" &&
        actions.some(({ type }) => type === "win" || type === "lose"))
    )
      protectedGameplay.add(trigger.entityId);
    for (const action of actions)
      if (action.type === "set_color") protectedGameplay.add(action.entityId);
  }

  const assess = (label: string, id?: string, defaultSurface?: string) => {
    const name = surfaceWords(label).join(" ");
    if (
      plainFinish.test(name) ||
      marker.test(name) ||
      authoredEffect.test(name)
    )
      return undefined;
    const description = describeFinish(label);
    const finishes =
      description.finishes.size || !id
        ? description.finishes
        : describeFinish(id).finishes;
    const requested = new Set<string>();
    for (const clause of promptFinishes)
      if ([...description.subjects].some((word) => clause.subjects.has(word)))
        for (const finish of clause.finishes) requested.add(finish);

    // A label can disambiguate two otherwise identical nouns, e.g. a stone
    // wall and a brick wall. Keep ambiguous descriptions unchanged.
    const named = finishes.size === 1 ? [...finishes][0] : undefined;
    if (requested.size === 1) return { id: [...requested][0], priority: 3 };
    if (named && (!requested.size || requested.has(named)))
      return { id: named, priority: 2 };
    if (!finishes.size && !requested.size) {
      const role = structuralFinishes.find(([match]) => match.test(name));
      const fallback = defaultSurface ?? role?.[1];
      if (fallback) return { id: fallback, priority: 1 };
    }
    return undefined;
  };

  const candidates: Candidate[] = [];
  for (const entity of draft.entities) {
    const { id, label, geometry, behavior, parentId } = entity;
    const description = surfaceWords(`${label} ${id}`).join(" ");
    const edit = requestedEdits.get(id);
    if (
      entity.stage !== "ready" ||
      geometry?.kind === "decal" ||
      explicitSurfaces.has(id) ||
      protectedGameplay.has(id) ||
      behavior?.type === "collect" ||
      behavior?.type === "portal" ||
      behavior?.type === "bounce" ||
      plainFinish.test(description) ||
      marker.test(description) ||
      authoredEffect.test(description)
    )
      continue;
    const slots = geometryMaterialSlotIds(geometry);
    const canFinishWhole =
      canApplyWholeSurface(entity) ||
      (!geometry && uniformProcedural.has(entity.geometrySourceId ?? id));
    if (existing.has(id)) {
      if (edit?.size !== 1 || slots.size || !canFinishWhole) continue;
      const [material] = edit;
      if (material !== entity.surface?.id)
        candidates.push({
          command: { type: "set_surface", id, surface: { id: material } },
          priority: 4,
          batch: id,
        });
      continue;
    }
    if (entity.surface || entity.surfaceSlots?.length) continue;
    const inGrid = !!parentId && gridLayouts.has(parentId);
    const batch = inGrid ? `${parentId}:${label}` : id;
    if (slots.size) {
      if (!surfaceSlotEditing) continue;
      for (const slot of slots) {
        const surface = assess(slot);
        if (surface)
          candidates.push({
            command: {
              type: "set_surface",
              id,
              slot,
              surface: { id: surface.id },
            },
            priority: surface.priority,
            batch,
          });
      }
      continue;
    }
    if (!canFinishWhole) continue;
    const surface = assess(
      label,
      inGrid ? undefined : id,
      geometry?.kind === "rock" ? "split-slate" : undefined,
    );
    if (surface)
      candidates.push({
        command: { type: "set_surface", id, surface: { id: surface.id } },
        priority: surface.priority,
        batch,
        repeatedGridRole: inGrid,
      });
  }

  candidates.sort((a, b) => b.priority - a.priority);
  const batches = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const { batch } = candidate;
    const commands = batches.get(batch);
    if (commands) commands.push(candidate);
    else batches.set(batch, [candidate]);
  }
  const result: SurfaceCommand[] = [];
  let surfaceSelections = 0;
  for (const batch of batches.values()) {
    if (batch.length > availableCommands - result.length) continue;
    const selections = batch[0].repeatedGridRole ? 1 : batch.length;
    if (surfaceSelections + selections > MAX_AUTOMATIC_SURFACES) continue;
    surfaceSelections += selections;
    result.push(...batch.map(({ command }) => command));
  }
  return result;
}
