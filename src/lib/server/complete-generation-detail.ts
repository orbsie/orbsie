import type { ModelCommand, Project } from "../protocol";

/** What a deterministic detail completion may read about the run. */
export interface DetailCompletionInput {
  /** The scene before this run. */
  readonly baseline: Project;
  /** The validated draft, including every command applied so far. */
  readonly draft: Project;
  readonly prompt: string;
  readonly selected?: string;
  readonly scopedToSelected: boolean;
  readonly browserModeling: boolean;
  readonly surfaceSlotEditing: boolean;
  readonly gridLayouts: ReadonlySet<string>;
  /** Scene records still available in this run. */
  readonly availableCommands: number;
}

/**
 * Upgrade under-detailed objects to detail generator recipes just before
 * the commit. This is the seam for a later package; it changes nothing yet.
 */
export function completeGenerationDetail(
  input: DetailCompletionInput,
): ModelCommand[] {
  void input;
  return [];
}
