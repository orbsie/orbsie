import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";

const [casesPath, originValue, reportPath, expectedRelease] =
  process.argv.slice(2);
if (
  !casesPath ||
  !originValue ||
  !reportPath ||
  !/^[a-f0-9]{64}$/.test(expectedRelease ?? "")
)
  throw Error("Pass CASES.json ORIGIN NEW_REPORT.json RELEASE_SHA256.");
const origin = new URL(originValue).origin;
const cases = JSON.parse(await readFile(casesPath, "utf8"));
assert(Array.isArray(cases) && cases.length > 0 && cases.length <= 250);

const results = [];
for (const { prompt, want, limit = 12 } of cases) {
  assert(typeof prompt === "string" && prompt.trim().length > 0);
  assert(Array.isArray(want) && want.every((id) => typeof id === "string"));
  assert(Number.isInteger(limit) && limit >= 1 && limit <= 12);
  const started = performance.now();
  const response = await fetch(`${origin}/api/catalog/search`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ query: prompt, limit }),
    signal: AbortSignal.timeout(12_000),
  });
  assert.equal(response.status, 200);
  const { version, releaseSha256, assets } = await response.json();
  assert.equal(
    releaseSha256,
    expectedRelease,
    `unexpected release for ${prompt}`,
  );
  const ids = assets.map(({ id }) => id);
  assert(ids.length <= limit && new Set(ids).size === ids.length);
  const missing = want.filter((id) => !ids.includes(id));
  results.push({
    prompt,
    want,
    limit,
    ids,
    missing,
    version,
    passed: want.length ? !missing.length : !ids.length,
    roundTripMs: Math.round(performance.now() - started),
  });
}

const report = {
  origin,
  releaseSha256: expectedRelease,
  total: results.length,
  passed: results.filter(({ passed }) => passed).length,
  misses: results
    .filter(({ passed }) => !passed)
    .map(({ prompt, ids, missing }) => ({ prompt, ids, missing })),
  realModelCalls: 0,
  results,
};
await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", {
  flag: "wx",
});
console.log(
  `Passed ${report.passed}/${report.total} labeled retrieval checks. Report ${reportPath}`,
);
if (report.passed !== report.total) process.exitCode = 1;
