import { describe, expect, it } from "vitest";
import {
  formatWait,
  generationHttpFailureCopy,
  generationNetworkFailureCopy,
  parseGenerationHttpFailure,
  retryAfterSeconds,
} from "../src/lib/generation-http-failure";

const headers = (values: Record<string, string> = {}) => new Headers(values);
const world = { freeAccess: true, landing: false };
const landing = { freeAccess: true, landing: true };

describe("refused generation requests", () => {
  it("reads the server's code, copy, wait, allowance and refund", () => {
    expect(
      parseGenerationHttpFailure(
        503,
        headers({ "Retry-After": "20", "X-Orbsie-Trial-Remaining": "2" }),
        {
          error:
            "The free AI provider is busy and didn't start your build. Your prompt wasn't counted; try again in a moment or connect a provider.",
          code: "FREE_PROVIDER_UNAVAILABLE",
        },
      ),
    ).toEqual({
      status: 503,
      code: "FREE_PROVIDER_UNAVAILABLE",
      serverMessage:
        "The free AI provider is busy and didn't start your build. Your prompt wasn't counted; try again in a moment or connect a provider.",
      retryAfterSeconds: 20,
      remaining: 2,
      refunded: true,
    });
    expect(
      parseGenerationHttpFailure(429, headers(), {
        error: "No free prompts left.",
        code: "FREE_LIMIT_REACHED",
        remaining: 0,
      }),
    ).toMatchObject({
      code: "FREE_LIMIT_REACHED",
      remaining: 0,
      refunded: false,
    });
  });

  it("ignores bodies and headers that are not plain server copy", () => {
    expect(
      parseGenerationHttpFailure(
        500,
        headers({ "Retry-After": "soon", "X-Orbsie-Trial-Remaining": "-1" }),
        {
          error: "<html><body>Bad gateway</body></html>",
          code: "lowercase-code",
        },
      ),
    ).toEqual({ status: 500, refunded: false });
    expect(parseGenerationHttpFailure(502, headers(), "text body")).toEqual({
      status: 502,
      refunded: false,
    });
    expect(
      parseGenerationHttpFailure(500, headers(), {
        error: "x".repeat(400),
      }),
    ).not.toHaveProperty("serverMessage");
  });

  it("reads Retry-After as seconds or a date, within an hour", () => {
    const now = Date.parse("2026-12-15T12:00:00Z");
    expect(retryAfterSeconds("20", now)).toBe(20);
    expect(retryAfterSeconds("Tue, 15 Dec 2026 12:00:30 GMT", now)).toBe(30);
    expect(retryAfterSeconds("Tue, 15 Dec 2026 11:00:00 GMT", now)).toBe(
      undefined,
    );
    expect(retryAfterSeconds("0", now)).toBeUndefined();
    expect(retryAfterSeconds("999999", now)).toBe(3600);
    expect(retryAfterSeconds(null, now)).toBeUndefined();
    expect(formatWait(20)).toBe("0:20");
    expect(formatWait(125)).toBe("2:05");
    expect(formatWait(0.2)).toBe("0:01");
  });

  it("says a server error happened on Orbsie's side, with the server's detail", () => {
    const generic = generationHttpFailureCopy(
      parseGenerationHttpFailure(500, headers(), {
        error: "The request could not be completed. Your saved world is safe.",
      }),
      world,
    );
    expect(generic).toBe(
      "Orbsie hit a snag on our side. Your last working scene is safe.",
    );
    expect(generic).not.toMatch(/AI provider/);
    expect(
      generationHttpFailureCopy(
        parseGenerationHttpFailure(500, headers(), {
          error: "Your prompt wasn't counted.",
        }),
        world,
      ),
    ).toBe(
      "Orbsie hit a snag on our side. Your prompt wasn't counted. Your last working scene is safe.",
    );
    expect(
      generationHttpFailureCopy(
        parseGenerationHttpFailure(504, headers(), undefined),
        { freeAccess: false, landing: false },
      ),
    ).toMatch(/^Orbsie hit a snag on our side\./);
  });

  it("never blames the user's own provider for free access", () => {
    for (const [status, body] of [
      [400, {}],
      [401, {}],
      [429, { error: "Your provider is busy or rate limited." }],
      [502, { error: "Your provider is temporarily unavailable." }],
      [503, {}],
    ] as const) {
      const copy = generationHttpFailureCopy(
        parseGenerationHttpFailure(status, headers(), body),
        world,
      );
      expect(copy).not.toMatch(/your (?:ai )?provider/i);
    }
    // A connected provider's own message stays as the server wrote it.
    expect(
      generationHttpFailureCopy(
        parseGenerationHttpFailure(401, headers(), {
          error:
            "The provider rejected your API key. Check your provider connection.",
        }),
        { freeAccess: false, landing: false },
      ),
    ).toMatch(/^The provider rejected your API key\./);
  });

  it("uses the server's words for a busy free service", () => {
    const copy = generationHttpFailureCopy(
      parseGenerationHttpFailure(503, headers(), {
        error:
          "The free AI provider is busy and didn't start your build. Your prompt wasn't counted; try again in a moment or connect a provider.",
        code: "FREE_PROVIDER_UNAVAILABLE",
      }),
      landing,
    );
    expect(copy).toBe(
      "The free AI provider is busy and didn't start your build. Your prompt wasn't counted; try again in a moment or connect a provider. Your prompt is ready to send again.",
    );
  });

  it("says Orbsie is busy when the server asks to wait", () => {
    expect(
      generationHttpFailureCopy(
        parseGenerationHttpFailure(429, headers({ "Retry-After": "20" }), {}),
        landing,
      ),
    ).toBe("Orbsie is busy right now. Your prompt is ready to send again.");
  });

  it("explains a request that never reached Orbsie", () => {
    expect(generationNetworkFailureCopy({ online: false, landing: true })).toBe(
      "You're offline. Try again when you reconnect. Your prompt is ready to send again.",
    );
    expect(generationNetworkFailureCopy({ online: true, landing: false })).toBe(
      "Orbsie couldn't be reached. Check your connection and try again. Your last working scene is safe.",
    );
  });
});
