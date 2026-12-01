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
type Candidate = { command: SurfaceCommand; priority: number; batch: string };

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

/** Complete deliberate finishes on new geometry just before the final commit. */
export function completeGenerationSurfaces({
  baseline,
  draft,
  prompt,
  surfaceSlotEditing,
  explicitSurfaces,
  gridLayouts,
  availableCommands,
}: {
  baseline: Project;
  draft: Project;
  prompt: string;
  surfaceSlotEditing: boolean;
  explicitSurfaces: ReadonlySet<string>;
  gridLayouts: ReadonlySet<string>;
  availableCommands: number;
}): SurfaceCommand[] {
  const limit = Math.min(availableCommands, MAX_AUTOMATIC_SURFACES);
  if (limit <= 0 || plainFinish.test(prompt)) return [];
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
    if (plainFinish.test(name) || marker.test(name)) return undefined;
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
    if (defaultSurface && !finishes.size && !requested.size)
      return { id: defaultSurface, priority: 1 };
    return undefined;
  };

  const candidates: Candidate[] = [];
  for (const entity of draft.entities) {
    const { id, label, geometry, behavior, parentId } = entity;
    const description = surfaceWords(`${label} ${id}`).join(" ");
    if (
      entity.stage !== "ready" ||
      existing.has(id) ||
      explicitSurfaces.has(id) ||
      entity.surface ||
      entity.surfaceSlots?.length ||
      protectedGameplay.has(id) ||
      behavior?.type === "collect" ||
      behavior?.type === "portal" ||
      behavior?.type === "bounce" ||
      plainFinish.test(description) ||
      marker.test(description)
    )
      continue;
    const inGrid = parentId && gridLayouts.has(parentId);
    const batch = inGrid ? `${parentId}:${label}` : id;
    const slots = geometryMaterialSlotIds(geometry);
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
    if (!canApplyWholeSurface(entity)) continue;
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
      });
  }

  candidates.sort((a, b) => b.priority - a.priority);
  const batches = new Map<string, SurfaceCommand[]>();
  for (const { batch, command } of candidates) {
    const commands = batches.get(batch);
    if (commands) commands.push(command);
    else batches.set(batch, [command]);
  }
  const result: SurfaceCommand[] = [];
  for (const commands of batches.values())
    if (commands.length <= limit - result.length) result.push(...commands);
  return result;
}
