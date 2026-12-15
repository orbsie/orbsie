/**
 * Request guard shared by every bench browser context. Inference-free by
 * construction: generation, provider, publish and non-loopback requests are
 * aborted and recorded as violations, which fail the run. Other writes the
 * app might attempt (cloud saves, diagnostics) are aborted and only logged.
 */
const VIOLATIONS = [
  ["generate", /^\/api\/generate/],
  ["provider", /^\/api\/(chatgpt|provider-session|models)(\/|$)/],
  ["provider", /^\/api\/auth\/sign-/],
  ["publish", /^\/api\/publish/],
];
const BLOCK_WRITES = [
  /^\/api\/projects/,
  /^\/api\/generation-runs/,
  /^\/api\/generated-models/,
  /^\/api\/orb-session/,
  /^\/api\/generation-diagnostics/,
  /^\/api\/waitlist/,
  /^\/api\/trial\/reset/,
];
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function createRouteLog() {
  return { violations: [], blockedWrites: [], api: {}, requests: 0 };
}

export async function installGuard(context, log, { allowOrigins = [] } = {}) {
  await context.route("**/*", async (route) => {
    const request = route.request();
    let url;
    try {
      url = new URL(request.url());
    } catch {
      return route.fallback();
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return route.fallback();
    log.requests++;
    if (!LOOPBACK.has(url.hostname) && !allowOrigins.includes(url.origin)) {
      log.violations.push({ type: "non-loopback", method: request.method(), url: url.origin + url.pathname });
      return route.abort();
    }
    for (const [type, pattern] of VIOLATIONS)
      if (pattern.test(url.pathname)) {
        log.violations.push({ type, method: request.method(), url: url.pathname });
        return route.abort();
      }
    if (url.pathname.startsWith("/api/")) {
      const key = `${request.method()} ${url.pathname.replace(/\/[a-f0-9]{16,}(?=\/|$)/g, "/:id")}`;
      log.api[key] = (log.api[key] ?? 0) + 1;
      if (!["GET", "HEAD"].includes(request.method()) && BLOCK_WRITES.some((p) => p.test(url.pathname))) {
        log.blockedWrites.push(key);
        return route.abort();
      }
    }
    return route.fallback();
  });
}

export function guardSummary(log) {
  return {
    requests: log.requests,
    violations: log.violations.length,
    violationList: log.violations.slice(0, 50),
    blockedWrites: [...new Set(log.blockedWrites)],
    api: log.api,
  };
}
