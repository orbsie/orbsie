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
  const prefix = continuationPrefix(text);
  return prefix
    ? { continuation: true, request: text.slice(prefix.length).trim() }
    : { continuation: false, request: text };
}

/** The instruction before the request, which may itself be continued. */
function continuationPrefix(text: string) {
  let length = 0;
  for (;;) {
    const prefix = [KEPT_OBJECTS_PREFIX, RECOVERED_WORLD_PREFIX].find(
      (candidate) => text.startsWith(candidate, length),
    );
    if (!prefix) return text.slice(0, length);
    length += prefix.length;
  }
}

/**
 * The instruction for a kept build's request after the user edited it: the
 * same continuation around the new words, so the run still finishes the kept
 * objects instead of building the request again beside them. Text that is
 * not a continuation, or an edit too long to frame, gives the request alone.
 */
export function keptDraftRequestEdit(continuation: string, request: string) {
  const prefix = continuationPrefix(continuation);
  const edited = `${prefix}${request}`;
  return prefix && edited.length <= PROMPT_LIMIT ? edited : request;
}

/**
 * Whether a prompt continues the same kept build as `continuation`: the
 * instruction itself, or the same instruction around an edit of its request
 * (see keptDraftRequestEdit).
 */
export function continuesKeptRequest(continuation: string, prompt: string) {
  const prefix = continuationPrefix(continuation);
  return (
    prompt === continuation ||
    (prefix !== "" &&
      prompt.length > prefix.length &&
      prompt.startsWith(prefix))
  );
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

/**
 * Whether a world is being built from nothing: its conversation holds one
 * request of the user's own at most, and the world held no objects before
 * it, as it still does or as its undo history keeps. The first change to a
 * catalog starter or an imported model is a change, not a launch.
 */
export function isLaunchBuild(state: {
  project: {
    entities: readonly unknown[];
    messages: readonly { role: string; text: string }[];
  };
  history: readonly { entities: readonly unknown[] }[];
}) {
  return (
    isFirstBuildConversation(state.project.messages) &&
    (state.project.entities.length === 0 ||
      state.history.some(({ entities }) => entities.length === 0))
  );
}
