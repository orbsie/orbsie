/**
 * The instruction that asks a run to finish a stopped or failed build from
 * the objects it kept. It is sent to the model as the prompt, but it is not
 * something the user wrote: the composer, Edit & resend and the transcript
 * show the original request instead.
 */
const KEPT_OBJECTS_PREFIX =
  "Continue this request from the kept objects. Preserve completed objects and finish only what remains: ";
/** The same instruction for a build recovered after a reload. */
const RECOVERED_WORLD_PREFIX =
  "Continue this request from the recovered world. Preserve completed objects and finish only what remains: ";
const PROMPT_LIMIT = 4000;

/** Ask the next run to finish a kept draft instead of rebuilding it. */
export function keptDraftContinuation(prompt: string) {
  const continuation = `${KEPT_OBJECTS_PREFIX}${prompt}`;
  return continuation.length <= PROMPT_LIMIT ? continuation : prompt;
}

/**
 * The user's own request inside a continuation instruction, and whether the
 * text was one. Text that is not a continuation is returned unchanged.
 */
export function splitKeptDraftContinuation(text: string): {
  continuation: boolean;
  request: string;
} {
  let request = text;
  let continuation = false;
  for (;;) {
    const prefix = [KEPT_OBJECTS_PREFIX, RECOVERED_WORLD_PREFIX].find(
      (candidate) => request.startsWith(candidate),
    );
    if (!prefix) break;
    continuation = true;
    request = request.slice(prefix.length);
  }
  return { continuation, request: continuation ? request.trim() : text };
}

/**
 * Whether a conversation holds at most one request of the user's own: the
 * world's first build, including any continuation of it.
 */
export function isFirstBuildConversation(
  messages: readonly { role: string; text: string }[],
) {
  let requests = 0;
  for (const message of messages)
    if (
      message.role === "user" &&
      !splitKeptDraftContinuation(message.text).continuation &&
      ++requests > 1
    )
      return false;
  return true;
}
