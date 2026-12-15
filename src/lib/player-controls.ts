import type { Entity, Project } from "./protocol";

const MOVEMENT_HELP = "W A S D / Arrow keys to move · Space to jump";

export function playerSpaceControl(
  project: Pick<Project, "game">,
): "Jump" | "Action" | undefined {
  if (project.game?.controller?.type !== "grid") return "Jump";
  if (
    project.game.rules.some(
      ({ trigger }) => trigger.type === "input" && trigger.action === "jump",
    )
  )
    return "Action";
}

/**
 * Describe only interactions the standalone runtime actually enables.
 *
 * Legacy bloom clicks are available only when there is no game program.
 * A game program routes clicks to its declared triggers.
 */
export function playerControlsHelp(
  project: Pick<Project, "entities" | "game">,
  touch = false,
) {
  const controller = project.game?.controller;
  let movement = touch
    ? "Use the controls below to move and jump"
    : MOVEMENT_HELP;
  if (controller?.type === "grid") {
    movement = touch
      ? "Tap the arrows to step"
      : "W A S D / Arrow keys to step";
    if (controller.repeat === "hold")
      movement = touch
        ? "Hold an arrow to keep moving"
        : "Hold W A S D or an arrow key to keep moving";
    if (playerSpaceControl(project))
      movement += touch ? " · Tap Action" : " · Space for action";
  }
  const interaction = touch ? "Tap" : "Click";
  if (project.game) {
    return project.game.rules.some((rule) => rule.trigger.type === "click")
      ? `${movement} · ${interaction} objects to interact`
      : movement;
  }

  return project.entities.some((entity) => entity.behavior?.type === "bloom")
    ? `${movement} · ${interaction} flowers to bloom`
    : movement;
}

const FALLBACK_COLLECTIBLE = { one: "treasure", many: "treasures" } as const;

/**
 * Name collectibles after their labels ("Crystal 3" -> crystal/crystals)
 * when every collectible shares one noun; otherwise a neutral word.
 */
export function collectibleNoun(
  entities: readonly Pick<Entity, "label" | "stage" | "behavior">[],
): { one: string; many: string } {
  const nouns = new Set<string>();
  for (const entity of entities) {
    if (entity.stage !== "ready" || entity.behavior?.type !== "collect")
      continue;
    nouns.add(
      entity.label
        .toLocaleLowerCase()
        .replace(/[^\p{L}\s-]+/gu, " ")
        .trim()
        .split(/[\s-]+/)
        .at(-1) ?? "",
    );
  }
  const [noun] = nouns;
  if (nouns.size !== 1 || !noun || noun.length > 20) return FALLBACK_COLLECTIBLE;
  if (/[^s]s$/.test(noun) && noun.length > 3)
    return { one: noun.slice(0, -1), many: noun };
  if (/(s|x|z|ch|sh)$/.test(noun)) return { one: noun, many: `${noun}es` };
  if (/[^aeiou]y$/.test(noun))
    return { one: noun, many: `${noun.slice(0, -1)}ies` };
  return { one: noun, many: `${noun}s` };
}
