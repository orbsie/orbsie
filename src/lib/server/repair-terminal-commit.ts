import { z } from "zod";
import { authoringPlaytestInputSchema } from "../authoring-playtest-input";
import { gameVerificationPlanSchema } from "../game-verification-plan";

const MAX_LINE_BYTES = 8 * 1024;
const MAX_SUFFIX_BYTES = 24;

const terminalCommitSchema = z.strictObject({
  type: z.literal("commit_revision"),
  message: z.string().max(1000),
  verification: gameVerificationPlanSchema,
  playtest: authoringPlaytestInputSchema.optional(),
});

export type TerminalCommit = z.infer<typeof terminalCommitSchema>;

/**
 * Recover a completed commit line with exactly one omitted array closer.
 *
 * This deliberately does not accept valid JSON, append a missing root closer,
 * or relax any of the command's schemas. Provider completion and authorship
 * remain the caller's responsibility.
 */
export function repairTerminalCommit(line: string): TerminalCommit | undefined {
  if (line.length > MAX_LINE_BYTES) return undefined;
  if (new TextEncoder().encode(line).byteLength > MAX_LINE_BYTES) {
    return undefined;
  }

  // A valid record must never be rewritten, even if it is not a commit.
  try {
    JSON.parse(line);
    return undefined;
  } catch {
    // Only malformed JSON is eligible for the narrow repair below.
  }

  const candidates = trailingClosingBraces(line);
  const repaired = new Map<string, TerminalCommit>();

  for (const index of candidates) {
    const candidate = `${line.slice(0, index)}]${line.slice(index)}`;
    let value: unknown;
    try {
      value = JSON.parse(candidate);
    } catch {
      continue;
    }

    const parsed = terminalCommitSchema.safeParse(value);
    if (parsed.success) repaired.set(candidate, parsed.data);
  }

  if (repaired.size !== 1) return undefined;
  return repaired.values().next().value;
}

/** Return eligible `}` offsets in the bounded trailing delimiter run. */
function trailingClosingBraces(line: string): number[] {
  const positions: number[] = [];
  let bytes = 0;
  let finalNonWhitespace: string | undefined;

  for (let index = line.length - 1; index >= 0; index -= 1) {
    const character = line[index];
    if (!isTrailingDelimiter(character)) break;

    // Every character in this run is ASCII, so its UTF-8 width is one byte.
    if (bytes === MAX_SUFFIX_BYTES) break;
    bytes += 1;

    if (
      finalNonWhitespace === undefined &&
      character !== " " &&
      character !== "\t" &&
      character !== "\n" &&
      character !== "\r"
    ) {
      finalNonWhitespace = character;
    }

    if (character === "}") {
      positions.push(index);
    }
  }

  // The existing final non-whitespace delimiter must be the root object's `}`.
  if (finalNonWhitespace !== "}") return [];

  // Positions were collected from right to left; order does not affect parsing.
  return positions;
}

function isTrailingDelimiter(character: string): boolean {
  return (
    character === "}" ||
    character === "]" ||
    character === " " ||
    character === "\t" ||
    character === "\n" ||
    character === "\r"
  );
}
