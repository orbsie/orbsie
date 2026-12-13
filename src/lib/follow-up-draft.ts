import { z } from "zod";
import { campaignFollowUpScopeSchema } from "./campaign-authoring-plan";
import type { Project } from "./protocol";

const FOLLOW_UP_DRAFT_KEY = "orbsie.follow-up-draft.v1";
const draftSchema = z.strictObject({
  projectId: z.string().min(1).max(80),
  accountId: z.string().min(1).max(256).nullable(),
  text: z.string().trim().min(1).max(4000),
  selected: z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .nullable(),
  targetLabel: z.string().max(100).optional(),
  campaignScope: campaignFollowUpScopeSchema.optional(),
  attempt: z
    .strictObject({
      revision: z.number().int().nonnegative(),
      messageIndex: z.number().int().nonnegative(),
    })
    .optional(),
});

export type FollowUpDraft = z.infer<typeof draftSchema>;
type DraftScope = Pick<FollowUpDraft, "projectId" | "accountId">;
type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function wasFollowUpApplied(draft: FollowUpDraft, saved: Project) {
  const attempt = draft.attempt;
  if (
    !attempt ||
    saved.id !== draft.projectId ||
    saved.revision <= attempt.revision
  )
    return false;
  const request = saved.messages[attempt.messageIndex];
  return (
    request?.role === "user" &&
    request.text === draft.text &&
    request.entityId ===
      (draft.campaignScope ? undefined : (draft.selected ?? undefined)) &&
    saved.messages[attempt.messageIndex + 1]?.role === "assistant"
  );
}

export function readFollowUpDraft(
  scope: DraftScope,
  storage?: DraftStorage,
): FollowUpDraft | undefined {
  try {
    const raw = (storage ?? window.sessionStorage).getItem(FOLLOW_UP_DRAFT_KEY);
    if (!raw || raw.length > 32_768) return undefined;
    const draft = draftSchema.safeParse(JSON.parse(raw));
    if (
      draft.success &&
      draft.data.projectId === scope.projectId &&
      draft.data.accountId === scope.accountId
    )
      return draft.data;
  } catch {
    // Blocked or corrupted tab storage must not prevent authoring.
  }
}

export function writeFollowUpDraft(
  draft: FollowUpDraft | null,
  storage?: DraftStorage,
) {
  try {
    const tab = storage ?? window.sessionStorage;
    if (draft === null) {
      tab.removeItem(FOLLOW_UP_DRAFT_KEY);
      return;
    }
    const valid = draftSchema.safeParse(draft);
    if (valid.success)
      tab.setItem(FOLLOW_UP_DRAFT_KEY, JSON.stringify(valid.data));
  } catch {
    // The queue remains usable in memory when tab storage is unavailable.
  }
}
