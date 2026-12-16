/**
 * Gate evaluation for the detail bench (--gate FILE). Gates fail closed: a
 * gate whose metric the run did not produce fails.
 *
 * Metric paths:
 *   delta.<group>.<metric>       relative summary delta (zero-safe; see gallery.mjs)
 *   absdelta.<group>.<metric>    absolute summary delta
 *   summary.<group>.<metric>     absolute summary median of this run
 *   perf.<profile>.<world>.<path> a perf number, e.g. restoreToSettledMs or orbit.p95
 *   bundle.<file>                bytes of a freshly built bundle file (runtimeJs, ...)
 *   bundledelta.<file>           bytes added versus the baseline's bundle
 *   guard.violations             forbidden requests attempted (visual, perf and export)
 *   export.pageErrors            standalone export smoke page errors
 *   export.pass                  1 when the export smoke passed, else 0
 */

const numberOrNull = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** The value a gate's metric path reads, or null when the run lacks it. */
export function gateValue(metric, metrics, deltas) {
  if (typeof metric !== "string") return null;
  const [kind, ...rest] = metric.split(".");
  if (kind === "summary") {
    const [group, name] = rest;
    return numberOrNull(metrics?.visual?.summary?.[group]?.[name]);
  }
  if (kind === "delta" || kind === "absdelta") {
    const [group, name] = rest;
    const entry = deltas?.summary?.[group]?.[name];
    return numberOrNull(kind === "delta" ? entry?.relative : entry?.absolute);
  }
  if (kind === "perf") {
    const [profile, world, ...path] = rest;
    return numberOrNull(path.reduce((node, key) => node?.[key], metrics?.perf?.worlds?.[world]?.[profile]));
  }
  if (kind === "bundle") {
    // Only a fresh build counts: committed sizes are not the candidate's bundle.
    if (metrics?.bundle?.source !== "built") return null;
    return numberOrNull(metrics.bundle[rest[0]]);
  }
  if (kind === "bundledelta") return numberOrNull(deltas?.bundle?.deltaBytes?.[rest[0]]);
  if (metric === "guard.violations") {
    const parts = [metrics?.guard?.violations, metrics?.guard?.perfViolations, metrics?.export?.guard?.violations].filter((v) => typeof v === "number");
    return parts.length ? parts.reduce((s, v) => s + v, 0) : null;
  }
  if (metric === "export.pageErrors") return numberOrNull(metrics?.export?.pageErrors);
  if (metric === "export.pass") return metrics?.export ? (metrics.export.pass ? 1 : 0) : null;
  return null;
}

export function evaluateGates(gates, metrics, deltas) {
  const results = [];
  for (const gate of gates?.gates ?? []) {
    const value = gateValue(gate.metric, metrics, deltas);
    const pass =
      value !== null &&
      (gate.min === undefined || value >= gate.min) &&
      (gate.max === undefined || value <= gate.max);
    results.push({ ...gate, value, pass });
  }
  return results;
}

/** Export smoke verdict: a clean player build, no page errors, no failed view, no forbidden request. */
export function exportPassed(result) {
  return (
    result?.playerBuild?.exitCode === 0 &&
    result.pageErrors === 0 &&
    !result.error &&
    Object.keys(result.viewports ?? {}).length > 0 &&
    Object.values(result.viewports).every((v) => !v.error) &&
    result.guard?.violations === 0
  );
}

/** True when any gate reads a perf number (those need serial, same-host runs). */
export function hasPerfGates(gates) {
  return (gates?.gates ?? []).some((gate) => typeof gate.metric === "string" && gate.metric.startsWith("perf."));
}

/**
 * Failures that do not come from user gates but must fail the run: tier
 * checks, capture coverage, the export smoke and perf jobs that still
 * errored after their retry.
 */
export function builtInFailures(metrics, profiles) {
  const failed = [];
  if (metrics.tiers?.failures?.length) failed.push({ name: "phone tiers", value: metrics.tiers.failures.join("; ") });
  if (metrics.visual?.coverage?.failed?.length)
    failed.push({ name: "capture coverage", value: metrics.visual.coverage.failed.map((f) => f.key).join("; ") });
  if (profiles.has("export")) {
    if (!metrics.export) failed.push({ name: "export smoke", value: "did not run" });
    else if (!metrics.export.pass) {
      const why = [];
      if (metrics.export.playerBuild && metrics.export.playerBuild.exitCode !== 0) why.push(`build-player exited ${metrics.export.playerBuild.exitCode}`);
      if (metrics.export.pageErrors) why.push(`${metrics.export.pageErrors} page errors`);
      for (const [name, v] of Object.entries(metrics.export.viewports ?? {})) if (v.error) why.push(`${name}: ${v.error}`);
      if (metrics.export.guard?.violations) why.push(`${metrics.export.guard.violations} forbidden requests`);
      if (metrics.export.error) why.push(metrics.export.error);
      failed.push({ name: "export smoke", value: why.join("; ") || "failed" });
    }
  }
  if (metrics.bundle?.source === "built" && metrics.bundle.build?.exitCode !== 0)
    failed.push({ name: "player build", value: `build-player exited ${metrics.bundle.build?.exitCode} (over budget or broken)` });
  const perfErrors = [];
  for (const [world, profilesOf] of Object.entries(metrics.perf?.worlds ?? {}))
    for (const [profile, r] of Object.entries(profilesOf)) if (r?.error) perfErrors.push(`${world}/${profile}: ${r.error}`);
  if (perfErrors.length) failed.push({ name: "perf jobs", value: perfErrors.join("; ") });
  return failed;
}
