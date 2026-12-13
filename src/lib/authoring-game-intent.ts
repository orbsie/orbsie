import type { Project } from "./protocol";

// Catch explicit requests even when a model returns only scenery. Authored
// plans and game commands provide intent signals for less explicit prompts.
const createGame =
  /^\s*(?:please\s+)?(?:build|create|design|generate|make)\s+(?:me\s+)?(?:an?\s+)?(?:(?!(?:about|for|from|of|that|the|with)\b)[\p{L}\d-]+\s+){0,4}(?:game|platformer)\b(?=\s*(?:$|[.!?]|(?:about|based|called|featuring|for|in|like|of|set|that|using|where|with)\b))/iu;
const clarifyGame =
  /^\s*i\s+(?:mean|meant)\s+(?:(?:an?|the)\s+)?(?:actual|complete|entire|full|playable|whole)\s+(?:[\p{L}\d-]+\s+){0,4}(?:game|platformer)\b(?=\s*(?:$|[,!.]|(?:about|based|called|featuring|for|in|instead|like|of|rather|set|that|using|where|with)\b))/iu;

// Genre shorthand is a game request unless the user explicitly asks for a prop.
const objectOnly =
  /\b(?:figurine|statue|sculpture|plush|diorama|logo|icon|render|illustration|character\s+model|game\s+model|no\s+gameplay|without\s+(?:any\s+)?gameplay|non[- ]playable)\b/iu;
const create = /^\s*(?:please\s+)?(?:build|create|design|generate|make)\b/iu;
const genre =
  /\b(?:pac[- ]?man|maze[- ]?chase|platformer|kart\s+racer|racing\s+game|tower\s+defen[cs]e|roguelike|dungeon\s+crawler|endless\s+runner|arcade\s+shooter|escape\s+room)\b/iu;
export function isGameCreationRequest(prompt: string) {
  return (
    !prompt.includes("?") &&
    !objectOnly.test(prompt) &&
    !/^\s*(?:please\s+)?(?:build|create|design|generate|make)\s+(?:this|that|my|existing)\b/iu.test(
      prompt,
    ) &&
    (createGame.test(prompt) ||
      (create.test(prompt) &&
        !/^\s*(?:please\s+)?(?:build|create|design|generate|make)\s+(?:me\s+)?(?:an?\s+)?(?:3d\s+)?model\b/iu.test(
          prompt,
        ) &&
        genre.test(prompt)))
  );
}

export function isGameCreationClarification(prompt: string) {
  return !prompt.includes("?") && clarifyGame.test(prompt);
}

export function needsGameplayVerification(
  prompt: string,
  baseline: Project,
  candidate: Project,
  declaredGame: boolean,
  hasPlaytest: boolean,
  authoredRules: boolean,
) {
  return (
    declaredGame ||
    hasPlaytest ||
    (authoredRules && candidate.game !== undefined) ||
    (!baseline.game &&
      (isGameCreationRequest(prompt) || isGameCreationClarification(prompt)))
  );
}
