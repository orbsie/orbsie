import type { Project } from "./protocol";

// Catch explicit requests even when a model returns only scenery. Authored
// plans and game commands provide intent signals for less explicit prompts.
const createGame =
  /^\s*(?:please\s+)?(?:build|create|design|generate|make)\s+(?:me\s+)?(?:an?\s+)?(?:(?!(?:about|for|from|of|that|the|with)\b)[\p{L}\d-]+\s+){0,4}(?:game|platformer)\b(?=\s*(?:$|[.!?]|(?:about|based|called|featuring|for|in|like|of|set|that|using|where|with)\b))/iu;
const clarifyGame =
  /^\s*i\s+(?:mean|meant)\s+(?:(?:an?|the)\s+)?(?:actual|complete|entire|full|playable|whole)\s+(?:[\p{L}\d-]+\s+){0,4}(?:game|platformer)\b(?=\s*(?:$|[,!.]|(?:about|based|called|featuring|for|in|instead|like|of|rather|set|that|using|where|with)\b))/iu;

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
      (createGame.test(prompt) || isGameCreationClarification(prompt)))
  );
}
