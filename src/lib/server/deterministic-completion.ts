import type { GenerationObservationPhase } from "../generation-observability";
import type { ModelCommand, Project } from "../protocol";
import { completeGenerationDetail } from "./complete-generation-detail";
import { completeGenerationSurfaces } from "./complete-generation-surfaces";

/** The generation run state deterministic completions read and write. */
export interface DeterministicCompletionContext {
  /** DeepSeek core passes are the only runs that complete surfaces today. */
  readonly deepSeekCorePass: boolean;
  readonly browserModeling: boolean;
  /** The scene before this run. */
  readonly baseline: Project;
  /** The validated draft, current after every applied command. */
  draft(): Project;
  readonly prompt: string;
  readonly selected?: string;
  readonly scopedToSelected: boolean;
  readonly surfaceSlotEditing: boolean;
  readonly uniformProcedural: ReadonlySet<string>;
  readonly explicitSurfaces: ReadonlySet<string>;
  readonly gridLayouts: ReadonlySet<string>;
  /** Scene records still available under the run's record cap. */
  availableCommands(): number;
  /** Count, validate, apply and stream one command, as model output is. */
  apply(command: ModelCommand): void;
  phase(name: GenerationObservationPhase): void;
}

/**
 * Server-side completions that run on the validated draft just before the
 * final commit: detail upgrades first, then library surfaces. Generation
 * calls this one seam, so later completions never edit generation.ts.
 */
export function runDeterministicCompletions(
  context: DeterministicCompletionContext,
) {
  const detail = completeGenerationDetail({
    baseline: context.baseline,
    draft: context.draft(),
    prompt: context.prompt,
    selected: context.selected,
    scopedToSelected: context.scopedToSelected,
    browserModeling: context.browserModeling,
    surfaceSlotEditing: context.surfaceSlotEditing,
    gridLayouts: context.gridLayouts,
    availableCommands: context.availableCommands(),
  });
  for (const command of detail) context.apply(command);
  if (context.deepSeekCorePass) {
    const surfaces = completeGenerationSurfaces({
      baseline: context.baseline,
      draft: context.draft(),
      prompt: context.prompt,
      selected: context.selected,
      scopedToSelected: context.scopedToSelected,
      surfaceSlotEditing: context.surfaceSlotEditing,
      uniformProcedural: context.uniformProcedural,
      explicitSurfaces: context.explicitSurfaces,
      gridLayouts: context.gridLayouts,
      availableCommands: context.availableCommands(),
    });
    for (const command of surfaces) context.apply(command);
    if (surfaces.length) context.phase("automatic-surface-completion");
  }
}
