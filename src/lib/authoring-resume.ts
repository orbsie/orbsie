import { z } from "zod";
import { compileAuthoringPlan, type AuthoringPlan } from "./authoring-plan";
import type { Project } from "./protocol";

export const authoringResumeSchema = z.strictObject({
  completedStepIds: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)).max(12),
});
export type AuthoringResume = z.infer<typeof authoringResumeSchema>;

/** Resume metadata selects work; it never grants inference or verification. */
export function validateAuthoringResume(
  project: Project,
  input: unknown,
): { plan: AuthoringPlan; completedStepIds: string[] } {
  const resume = authoringResumeSchema.parse(input);
  if (!project.authoring?.plan)
    throw Error("This world has no saved build plan.");
  const plan = compileAuthoringPlan(
    project.authoring.plan,
    project.entities.map(({ id }) => id),
  );
  const complete = new Set(resume.completedStepIds);
  if (complete.size !== resume.completedStepIds.length)
    throw Error("The saved build cursor repeats a step.");
  for (const id of complete) {
    const step = plan.steps.find((entry) => entry.id === id);
    if (!step || step.dependsOn.some((dependency) => !complete.has(dependency)))
      throw Error("The saved build cursor is not dependency complete.");
  }
  return { plan, completedStepIds: [...complete] };
}
