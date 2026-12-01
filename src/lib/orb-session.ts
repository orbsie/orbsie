export const ORB_SESSION_PARAMETER = "session";

const adjectives = [
  "amber",
  "bright",
  "calm",
  "clear",
  "coral",
  "cosmic",
  "crisp",
  "dewy",
  "gentle",
  "glossy",
  "golden",
  "green",
  "lilac",
  "lively",
  "lucid",
  "lunar",
  "mellow",
  "mint",
  "misty",
  "pearly",
  "quiet",
  "rosy",
  "ruby",
  "silky",
  "silver",
  "soft",
  "solar",
  "still",
  "sunny",
  "tiny",
  "velvet",
  "violet",
] as const;
const subjects = [
  "arch",
  "aurora",
  "bay",
  "bloom",
  "canyon",
  "cove",
  "dawn",
  "dune",
  "fern",
  "finch",
  "fjord",
  "garden",
  "glade",
  "harbor",
  "islet",
  "kite",
  "lagoon",
  "maple",
  "meadow",
  "moon",
  "moss",
  "nova",
  "orbit",
  "pebble",
  "petal",
  "pond",
  "reef",
  "river",
  "spark",
  "star",
  "willow",
  "wren",
] as const;
const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const supportedId = /^[\w-]{1,80}$/;

/** The two words identify the world at a glance. The suffix preserves its full ID. */
export function orbSessionId(projectId: string): string | undefined {
  if (!supportedId.test(projectId)) return;
  let hash = 2166136261;
  for (let i = 0; i < projectId.length; i++)
    hash = Math.imul(hash ^ projectId.charCodeAt(i), 16777619);
  const suffix = uuidPattern.test(projectId)
    ? `u${BigInt(`0x${projectId.replaceAll("-", "")}`).toString(36)}`
    : `i${projectId}`;
  return `${adjectives[hash & 31]}-${subjects[(hash >>> 5) & 31]}-${suffix}`;
}

export function projectIdForOrbSession(
  value: string | null,
): string | undefined {
  const match = value?.match(/^[a-z]{1,12}-[a-z]{1,12}-([ui])([\w-]{1,80})$/);
  if (!match) return;
  let projectId = match[2];
  if (match[1] === "u") {
    if (!/^[a-z0-9]{1,25}$/.test(projectId)) return;
    let decoded = 0n;
    for (const digit of projectId)
      decoded = decoded * 36n + BigInt(parseInt(digit, 36));
    const hex = decoded.toString(16);
    if (hex.length > 32) return;
    const padded = hex.padStart(32, "0");
    projectId = [
      padded.slice(0, 8),
      padded.slice(8, 12),
      padded.slice(12, 16),
      padded.slice(16, 20),
      padded.slice(20),
    ].join("-");
  }
  if (orbSessionId(projectId) === value) return projectId;
}

export function setOrbSession(url: URL, projectId: string): URL {
  const session = orbSessionId(projectId);
  if (session) url.searchParams.set(ORB_SESSION_PARAMETER, session);
  return url;
}
