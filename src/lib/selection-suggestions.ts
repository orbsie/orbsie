import { deriveAuthoringEditScope } from "./authoring-edit-scope";
import { collectibleNoun } from "./player-controls";
import type { Entity, Project } from "./protocol";

export type EditSuggestion = { label: string; prompt: string };

const MAX_SUGGESTIONS = 3;

/** The everyday name of an object: "tree" for "Tree / default". */
export function objectNoun(label: string) {
  const name =
    label
      .split("/")[0]
      .toLowerCase()
      .match(/\p{L}+(?:['’-]\p{L}+)*/gu)
      ?.join(" ") ?? "";
  return name && name.length <= 24 && name.split(" ").length <= 3
    ? name
    : undefined;
}

function plural(noun: string) {
  if (/[^aeiou]y$/.test(noun)) return `${noun.slice(0, -1)}ies`;
  if (/(?:s|x|z|ch|sh)$/.test(noun)) return `${noun}es`;
  return `${noun}s`;
}

function hue(color: string) {
  if (!/^#[0-9a-f]{6}/i.test(color)) return undefined;
  const value = Number.parseInt(color.slice(1, 7), 16);
  const [r, g, b] = [value >> 16, (value >> 8) & 255, value & 255].map(
    (channel) => channel / 255,
  );
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta < 0.08) return undefined;
  const degrees =
    max === r
      ? ((g - b) / delta) % 6
      : max === g
        ? (b - r) / delta + 2
        : (r - g) / delta + 4;
  return (degrees * 60 + 360) % 360;
}

// A color that reads as a clear change from the current one.
const accents = [
  ["pink", 330],
  ["gold", 45],
  ["teal", 175],
  ["purple", 275],
] as const;
function contrastingColor(color: string | undefined) {
  const current = color === undefined ? undefined : hue(color);
  if (current === undefined) return "pink";
  const distance = (degrees: number) => {
    const gap = Math.abs(degrees - current) % 360;
    return Math.min(gap, 360 - gap);
  };
  return accents.reduce((best, accent) =>
    distance(accent[1]) > distance(best[1]) ? accent : best,
  )[0];
}

function resolvesTo(prompt: string, selected: string, project: Project) {
  try {
    const scope = deriveAuthoringEditScope(prompt, selected, project);
    return scope.kind === "selected" && scope.targetId === selected;
  } catch {
    return false;
  }
}

function forSelection(project: Project, selected: string) {
  const node =
    project.entities.find(({ id }) => id === selected) ??
    project.groups?.find(({ id }) => id === selected);
  if (!node) return [];
  const entity = "stage" in node ? (node as Entity) : undefined;
  const noun = objectNoun(node.label);
  const behavior = entity?.behavior?.type;
  const first: EditSuggestion =
    behavior === "move"
      ? { label: "Move at half speed", prompt: "Make it move at half speed" }
      : noun
        ? { label: `Make the ${noun} glow`, prompt: `Make the ${noun} glow` }
        : { label: "Make it glow", prompt: "Make it glow" };
  const color = contrastingColor(entity?.color);
  return [
    first,
    { label: "Twice as big", prompt: "Make it twice as big" },
    { label: `Paint it ${color}`, prompt: `Paint it ${color}` },
  ].filter(({ prompt }) => resolvesTo(prompt, selected, project));
}

function forWorld(project: Project): EditSuggestion[] {
  const ready = project.entities.filter(({ stage }) => stage === "ready");
  const suggestions: EditSuggestion[] = [];
  if (ready.some(({ behavior }) => behavior?.type === "collect")) {
    const { many } = collectibleNoun(ready);
    suggestions.push({
      label: `Add 3 more ${many}`,
      prompt: `Add 3 more ${many}`,
    });
  } else if (!project.game?.rules.length)
    suggestions.push({
      label: "Add things to collect",
      prompt: "Add five things to collect and a score counter",
    });
  const mover = ready.find(({ behavior }) => behavior?.type === "move");
  const movers = mover && objectNoun(mover.label)?.split(" ").at(-1);
  if (movers)
    suggestions.push({
      label: `Faster ${plural(movers)}`,
      prompt: `Make the moving ${plural(movers)} faster`,
    });
  suggestions.push({ label: "Sunset sky", prompt: "Make the sky a sunset" });
  return suggestions;
}

/**
 * Up to three follow-up prompts that fit what the user is looking at: the
 * selected object, or the world's game. Prompts that refer to "this" or "it"
 * appear only with a selection, and every selected suggestion is checked to
 * stay scoped to that selection.
 */
export function editSuggestions(
  project: Project,
  selected: string | undefined,
): EditSuggestion[] {
  if (!project.entities.length) return [];
  return (selected ? forSelection(project, selected) : forWorld(project)).slice(
    0,
    MAX_SUGGESTIONS,
  );
}
