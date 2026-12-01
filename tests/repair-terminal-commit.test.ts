import { describe, expect, it } from "vitest";
import { repairTerminalCommit } from "../src/lib/server/repair-terminal-commit";

const verification = {
  version: 1,
  cases: [
    {
      id: "route",
      gridRoute: { targets: ["goal"] },
      checks: [{ type: "outcome", outcome: "won" }],
    },
  ],
};

function commitLine(
  options: {
    type?: string;
    message?: unknown;
    playtest?: unknown;
    verification?: unknown;
    includeVerification?: boolean;
    extra?: Record<string, unknown>;
  } = {},
): string {
  const value: Record<string, unknown> = {
    type: options.type ?? "commit_revision",
    message: options.message ?? "Ready",
  };
  if ("playtest" in options) value.playtest = options.playtest;
  Object.assign(value, options.extra);
  if (options.includeVerification !== false) {
    value.verification = options.verification ?? verification;
  }
  return JSON.stringify(value);
}

function omitCasesCloser(line: string): string {
  const completeSuffix = "}]}]}}";
  expect(line.endsWith(completeSuffix)).toBe(true);
  const omittedSuffix = "}]}}}";
  return `${line.slice(0, -completeSuffix.length)}${omittedSuffix}`;
}

describe("repairTerminalCommit", () => {
  it("repairs only the omitted cases-array closer in the completed suffix", () => {
    const complete = commitLine();
    expect(complete.endsWith("}]}]}}")).toBe(true);

    const omitted = omitCasesCloser(complete);
    expect(omitted.endsWith("}]}}}")).toBe(true);
    expect(repairTerminalCommit(omitted)).toEqual(JSON.parse(complete));
  });

  it("preserves escaped delimiters in nested strings and accepts valid playtests", () => {
    const complete = commitLine({
      message: 'Shapes }]}}} and quote: \\" stay in the message',
      playtest: {
        expected: "won",
        segments: [{ frames: 1, held: ["right"] }],
      },
    });
    const repaired = repairTerminalCommit(omitCasesCloser(complete));

    expect(repaired).toEqual(JSON.parse(complete));
  });

  it("leaves every syntactically valid input untouched", () => {
    expect(repairTerminalCommit(commitLine())).toBeUndefined();
    expect(
      repairTerminalCommit(
        JSON.stringify({ type: "reserve_entity", entity: {} }),
      ),
    ).toBeUndefined();
  });

  it("rejects other commands, malformed scalar data, and invalid schemas", () => {
    expect(
      repairTerminalCommit(omitCasesCloser(commitLine({ type: "set_game" }))),
    ).toBeUndefined();
    expect(
      repairTerminalCommit(omitCasesCloser(commitLine({ message: 7 }))),
    ).toBeUndefined();
    const missingMessage = JSON.parse(commitLine()) as Record<string, unknown>;
    delete missingMessage.message;
    expect(
      repairTerminalCommit(omitCasesCloser(JSON.stringify(missingMessage))),
    ).toBeUndefined();
    expect(
      repairTerminalCommit(
        omitCasesCloser(commitLine({ message: "x".repeat(1001) })),
      ),
    ).toBeUndefined();
    expect(
      repairTerminalCommit(
        omitCasesCloser(
          commitLine({ verification: { ...verification, version: 2 } }),
        ),
      ),
    ).toBeUndefined();
    expect(
      repairTerminalCommit(
        omitCasesCloser(
          commitLine({
            playtest: {
              expected: "maybe",
              segments: [{ frames: 1, held: [] }],
            },
          }),
        ),
      ),
    ).toBeUndefined();
    expect(
      repairTerminalCommit(
        omitCasesCloser(commitLine({ extra: { unexpected: true } })),
      ),
    ).toBeUndefined();
  });

  it("requires verification and a complete record ending in its existing root brace", () => {
    const withoutVerification = JSON.stringify({
      type: "commit_revision",
      message: "Ready",
      playtest: {
        expected: "won",
        segments: [{ frames: 1, held: [] }],
      },
    });
    const missingSegmentCloser = withoutVerification.replace("]}]}}", "]}}}");
    expect(missingSegmentCloser).not.toBe(withoutVerification);
    expect(repairTerminalCommit(missingSegmentCloser)).toBeUndefined();

    const validButMissingRoot = omitCasesCloser(commitLine()).slice(0, -1);
    expect(repairTerminalCommit(validButMissingRoot)).toBeUndefined();
    expect(
      repairTerminalCommit(
        '{"type":"commit_revision","message":"unfinished }]}}}',
      ),
    ).toBeUndefined();
  });

  it("rejects records needing multiple edits or with competing closing sites", () => {
    const complete = commitLine();
    const missingTwoClosers = complete.replace("}]}]}}", "}}}}");
    expect(repairTerminalCommit(missingTwoClosers)).toBeUndefined();

    const ambiguousLooking = `${omitCasesCloser(complete)}}}`;
    expect(repairTerminalCommit(ambiguousLooking)).toBeUndefined();
  });

  it("enforces the input and trailing-suffix bounds", () => {
    expect(
      repairTerminalCommit(
        `${omitCasesCloser(commitLine())}${" ".repeat(8192)}`,
      ),
    ).toBeUndefined();
    expect(
      repairTerminalCommit(`${omitCasesCloser(commitLine())}${" ".repeat(25)}`),
    ).toBeUndefined();
  });
});
