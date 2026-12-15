export type ConnectionNotice =
  | "free-exhausted"
  | "free-capacity"
  | "free-unavailable"
  | "offline"
  | "openai-key-unverified"
  | "provider-key-rejected"
  | "provider-access-denied"
  | "provider-payment"
  | "provider-rate-limited";

const copy = {
  // Signing in does not add free prompts, so neither copy suggests it.
  "free-exhausted": {
    signedOut:
      "No free prompts are available right now. Connect a provider to keep creating. Your draft is saved on this device.",
    signedIn:
      "No free prompts are available right now. Connect a provider to keep creating.",
  },
  "free-capacity":
    "Free building is at capacity today and resets at 00:00 UTC. Your prompt is back in the chat; connect a provider to keep building now.",
  "free-unavailable":
    "The free provider couldn't complete this request. Your prompt is back in the chat; try again in a moment or connect a provider.",
  offline:
    "You're offline. Your draft is saved on this device — try again when you reconnect.",
  "openai-key-unverified":
    "Check your OpenAI API key and choose an available model to continue. Your prompt is still here.",
  "provider-key-rejected":
    "Your provider rejected your API key. Check the key in your connection settings and try again.",
  "provider-access-denied":
    "Your provider denied access to this model. Check the key permissions and provider settings.",
  "provider-payment":
    "Your provider could not authorize payment. Check its credits and spending limits.",
  "provider-rate-limited": "Your provider is busy. Wait a moment and retry.",
} as const;

// Before anything is built there is no draft or chat yet: the prompt waits
// in the box it was typed in.
const withoutWorld: Partial<Record<ConnectionNotice, string>> = {
  "free-exhausted":
    "No free prompts are available right now. Connect a provider to keep creating.",
  "free-capacity":
    "Free building is at capacity today and resets at 00:00 UTC. Your prompt is ready to send again; connect a provider to keep building now.",
  "free-unavailable":
    "The free provider couldn't complete this request. Your prompt is ready to send again; try again in a moment or connect a provider.",
  offline:
    "You're offline. Your prompt is ready to send again when you reconnect.",
};

export function connectionNoticeCopy(
  notice: ConnectionNotice,
  {
    signedIn = false,
    hasWorld = true,
  }: { signedIn?: boolean; hasWorld?: boolean } = {},
): string {
  const empty = hasWorld ? undefined : withoutWorld[notice];
  if (empty) return empty;
  const entry = copy[notice];
  if (typeof entry === "string") return entry;
  return signedIn ? entry.signedIn : entry.signedOut;
}

export function noticeForGenerationCode(
  code: string | undefined,
): ConnectionNotice | undefined {
  switch (code) {
    case "FREE_LIMIT_REACHED":
      return "free-exhausted";
    case "FREE_POOL_AT_CAPACITY":
      return "free-capacity";
    case "FREE_PROVIDER_UNAVAILABLE":
      return "free-unavailable";
    case "PROVIDER_AUTH_REJECTED":
      return "provider-key-rejected";
    case "PROVIDER_ACCESS_DENIED":
      return "provider-access-denied";
    default:
      return undefined;
  }
}
