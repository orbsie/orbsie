import { describe, expect, it } from "vitest";
import {
  connectionNoticeCopy,
  noticeForGenerationCode,
} from "../src/lib/connection-messages";

describe("connection message catalog", () => {
  it("never suggests signing in, which grants no free prompts", () => {
    const signedOut = connectionNoticeCopy("free-exhausted", {
      signedIn: false,
    });
    expect(signedOut).toMatch(/Connect a provider/);
    expect(signedOut).toMatch(/draft is saved/);
    expect(signedOut).not.toMatch(/sign in/i);
    expect(connectionNoticeCopy("free-exhausted", { signedIn: true })).toMatch(
      /Connect a provider/,
    );
    expect(connectionNoticeCopy("free-capacity")).toMatch(
      /at capacity today.*00:00 UTC.*connect a provider/i,
    );
  });

  it("returns stable user-facing copy for every notice", () => {
    for (const notice of [
      "free-capacity",
      "free-unavailable",
      "offline",
      "provider-key-rejected",
      "provider-access-denied",
      "provider-payment",
      "provider-rate-limited",
    ] as const) {
      const text = connectionNoticeCopy(notice, { signedIn: false });
      expect(text.length).toBeGreaterThan(20);
      expect(text).not.toMatch(/error|failed|invalid/i);
    }
    expect(connectionNoticeCopy("free-unavailable")).toMatch(
      /prompt is back in the chat.*connect a provider/i,
    );
  });

  it("maps generation error codes to notices", () => {
    expect(noticeForGenerationCode("FREE_LIMIT_REACHED")).toBe(
      "free-exhausted",
    );
    expect(noticeForGenerationCode("FREE_POOL_AT_CAPACITY")).toBe(
      "free-capacity",
    );
    expect(noticeForGenerationCode("FREE_PROVIDER_UNAVAILABLE")).toBe(
      "free-unavailable",
    );
    expect(noticeForGenerationCode("PROVIDER_AUTH_REJECTED")).toBe(
      "provider-key-rejected",
    );
    expect(noticeForGenerationCode("PROVIDER_ACCESS_DENIED")).toBe(
      "provider-access-denied",
    );
    expect(noticeForGenerationCode("SOMETHING_ELSE")).toBeUndefined();
    expect(noticeForGenerationCode(undefined)).toBeUndefined();
  });
});
