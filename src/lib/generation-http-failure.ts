/**
 * What a refused /api/generate response said, so the editor can explain it
 * in the server's own words instead of one provider-blaming message.
 */
export type GenerationHttpFailure = {
  status: number;
  /** The server's machine code, such as FREE_PROVIDER_UNAVAILABLE. */
  code?: string;
  /** The server's own short explanation for people. */
  serverMessage?: string;
  /** Seconds to wait before trying again (Retry-After). */
  retryAfterSeconds?: number;
  /** Free prompts left after this response. */
  remaining?: number;
  /** The server said the prompt was not counted. */
  refunded: boolean;
};

const MAX_RETRY_AFTER_SECONDS = 3600;
const MAX_SERVER_MESSAGE = 280;
// Generic copy the server uses when it has nothing specific to say.
const GENERIC_SERVER_MESSAGE = /^The request could not be completed\b/;
const REFUNDED = /\b(?:wasn[’']t|was not|isn[’']t|is not) counted\b/i;
// A sentence that blames "your provider", which free access does not have.
const BLAMES_OWN_PROVIDER = /(?:^|[.!?]\s+)your (?:ai )?provider\b/i;

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Retry-After as whole seconds: delta-seconds or an HTTP date. */
export function retryAfterSeconds(
  value: string | null | undefined,
  now = Date.now(),
): number | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  const seconds = /^\d+$/.test(text)
    ? Number(text)
    : Math.ceil((Date.parse(text) - now) / 1000);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return Math.min(seconds, MAX_RETRY_AFTER_SECONDS);
}

function serverMessage(value: unknown) {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/\s+/g, " ").trim();
  // Only short, plain sentences: never markup or a stack trace.
  if (
    !text ||
    text.length > MAX_SERVER_MESSAGE ||
    /[<>{}]|\bat \S+:\d+/.test(text)
  )
    return undefined;
  return text;
}

export function parseGenerationHttpFailure(
  status: number,
  headers: Pick<Headers, "get">,
  body: unknown,
  now = Date.now(),
): GenerationHttpFailure {
  const source = record(body);
  const code =
    typeof source?.code === "string" &&
    /^[A-Z][A-Z0-9_]{1,63}$/.test(source.code)
      ? source.code
      : undefined;
  const message = serverMessage(source?.error);
  const remainingHeader = headers.get("X-Orbsie-Trial-Remaining");
  const remaining =
    remainingHeader !== null && /^\d+$/.test(remainingHeader.trim())
      ? Number(remainingHeader)
      : typeof source?.remaining === "number" &&
          Number.isSafeInteger(source.remaining) &&
          source.remaining >= 0
        ? source.remaining
        : undefined;
  const retryAfter = retryAfterSeconds(headers.get("Retry-After"), now);
  return {
    status,
    ...(code ? { code } : {}),
    ...(message ? { serverMessage: message } : {}),
    ...(retryAfter !== undefined ? { retryAfterSeconds: retryAfter } : {}),
    ...(remaining !== undefined ? { remaining } : {}),
    refunded: Boolean(message && REFUNDED.test(message)),
  };
}

/** "0:20" for a short wait, "2:05" for a longer one. */
export function formatWait(seconds: number) {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * One plain explanation for a refused request. `freeAccess` never blames
 * the user's own provider; `landing` says where the prompt went.
 */
export function generationHttpFailureCopy(
  failure: GenerationHttpFailure,
  { freeAccess, landing }: { freeAccess: boolean; landing: boolean },
): string {
  const { status, code, serverMessage: message } = failure;
  const specific =
    message &&
    !GENERIC_SERVER_MESSAGE.test(message) &&
    !(freeAccess && BLAMES_OWN_PROVIDER.test(message))
      ? message
      : undefined;
  const lead =
    code === "FREE_PROVIDER_UNAVAILABLE"
      ? (specific ??
        "The free AI service is busy and didn't start your build. Try again in a moment.")
      : failure.retryAfterSeconds !== undefined &&
          (status === 429 || status === 503)
        ? "Orbsie is busy right now."
        : status >= 500 && (status === 500 || !specific)
          ? `Orbsie hit a snag on our side.${specific ? ` ${specific}` : ""}`
          : (specific ??
            (status === 429
              ? "Orbsie is busy right now. Wait a moment and try again."
              : freeAccess
                ? "Orbsie couldn't start this build. Try again in a moment."
                : "Your AI provider could not complete this request. Check its connection or try again."));
  return `${lead} ${
    landing
      ? "Your prompt is ready to send again."
      : "Your last working scene is safe."
  }`;
}

/** Codes for a spent free allowance, which the connection dialog explains. */
export function spentFreeAllowance(code: string | undefined) {
  return code === "FREE_LIMIT_REACHED" || code === "FREE_POOL_AT_CAPACITY";
}

/** One short chat line for a spent allowance; the dialog says the rest. */
export function spentFreeAllowanceActivity(code: string | undefined) {
  return code === "FREE_POOL_AT_CAPACITY"
    ? "Free building is at capacity today, so this prompt didn’t start."
    : "No free prompts are available right now, so this prompt didn’t start.";
}

/** A refused request, with what the server said about it. */
export class GenerationHttpError extends Error {
  constructor(readonly failure: GenerationHttpFailure) {
    super("Generation request failed.");
    this.name = "GenerationHttpError";
  }
}

/** Copy for a request that never reached Orbsie. */
export function generationNetworkFailureCopy({
  online,
  landing,
}: {
  online: boolean;
  landing: boolean;
}) {
  return `${
    online
      ? "Orbsie couldn't be reached. Check your connection and try again."
      : "You're offline. Try again when you reconnect."
  } ${landing ? "Your prompt is ready to send again." : "Your last working scene is safe."}`;
}
