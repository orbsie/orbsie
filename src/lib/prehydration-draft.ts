/**
 * Text typed into the server-rendered composer before React hydrates lives
 * only in the DOM. The composer is a controlled field whose draft starts
 * empty, so its next render would clear that text and leave Create disabled.
 * At hydration the shell adopts the typed text as the draft instead. A draft
 * the app already holds wins, and blank text is ignored.
 */
export function adoptPrehydrationDraft(
  field: Pick<HTMLTextAreaElement, "value"> | null | undefined,
  draft: { get(): string; set(next: string): void },
): boolean {
  const typed = field?.value;
  if (!typed?.trim() || draft.get()) return false;
  draft.set(typed);
  return true;
}
