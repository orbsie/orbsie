#!/usr/bin/env node
/**
 * Prints a markdown summary of a detail-bench output directory: coverage,
 * guard, tiers, summary medians, noise floor, structural aggregate, perf and
 * export results.
 *
 *   node scripts/detail-bench/report.mjs DIR [--perf DIR]
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { deltaThreshold } from "./gallery.mjs";
import { perfTable } from "./perf.mjs";

const args = process.argv.slice(2);
const dir = resolve(args[0] ?? ".");
const perfDir = args.includes("--perf") ? resolve(args[args.indexOf("--perf") + 1]) : dir;
const read = async (path) => (existsSync(path) ? JSON.parse(await readFile(path, "utf8")) : null);
const metrics = await read(join(dir, "metrics.json"));
const noise = await read(join(dir, "noise.json"));
const perfMetrics = perfDir === dir ? metrics : await read(join(perfDir, "metrics.json"));
const out = [];
const pct = (v) => (v === null || v === undefined ? "–" : `${(v * 100).toFixed(2)}%`);

if (metrics) {
  out.push(`Target ${metrics.target?.commit ?? metrics.target?.origin}, renderer ${metrics.renderer}, created ${metrics.createdAt}.`);
  if (metrics.visual) {
    const c = metrics.visual.coverage;
    out.push(`\n## Coverage\n\n${c?.captured ?? "?"} captures of ${c?.requested ?? "?"} requested (${c?.notApplicable?.length ?? 0} focus shots not applicable: the world has fewer non-floor objects; ${c?.failed?.length ?? 0} failures). Capture time ${metrics.visual.seconds} s per run.`);
    if (c?.notApplicable?.length) out.push(`Not applicable: ${c.notApplicable.join(", ")}.`);
  }
  const guards = [
    ["visual", metrics.guard?.requests !== undefined ? metrics.guard : null],
    ["perf", metrics.perf?.guard],
    ["export", metrics.export?.guard],
  ].filter(([, g]) => g);
  if (guards.length) {
    out.push(`\n## Request guard`);
    for (const [name, g] of guards)
      out.push(`\n${name}: ${g.requests} requests, ${g.violations} violations, ${g.blockedWrites?.length ?? 0} blocked writes. API calls: ${Object.entries(g.api ?? {}).map(([k, v]) => `${k} x${v}`).join(", ") || "none"}.`);
  }
  if (metrics.tiers) {
    const phone = Object.entries(metrics.tiers.rows).filter(([k]) => k.endsWith("/phone"));
    const maxPhone = Math.max(...phone.map(([, r]) => r.maxFullFormations));
    const shadows = [...new Set(phone.map(([, r]) => r.shadowMapSize))];
    const ratios = [...new Set(phone.map(([, r]) => r.pixelRatio))];
    out.push(`\n## Tiers\n\nPhone: shadow map ${shadows.join("/")}, pixel ratio ${ratios.join("/")}, at most ${maxPhone} full formations (ceiling 64). Failures: ${metrics.tiers.failures.length ? metrics.tiers.failures.join("; ") : "none"}.`);
  }
  if (metrics.visual?.summary) {
    const keys = Object.keys(metrics.visual.summary);
    const names = Object.keys(metrics.visual.summary[keys[0]]);
    out.push(`\n## Summary medians\n\n| metric | ${keys.join(" | ")} |\n| --- | ${keys.map(() => "---:").join(" | ")} |`);
    for (const name of names) out.push(`| ${name} | ${keys.map((k) => metrics.visual.summary[k][name] ?? "–").join(" | ")} |`);
  }
  if (metrics.structural?.aggregate) {
    out.push(`\n## Structural aggregate (detail-inspection)\n\n| field | value |\n| --- | ---: |`);
    for (const [k, v] of Object.entries(metrics.structural.aggregate)) if (typeof v !== "object") out.push(`| ${k} | ${v} |`);
  }
  if (metrics.bundle) {
    const b = metrics.bundle;
    const source = b.source === "built" ? `fresh build-player in a scratch copy, exit ${b.build?.exitCode}` : "committed files, not a fresh build";
    out.push(`\n## Bundle\n\nruntime.js ${b.runtimeJs} B; generated-geometry-worker.js ${b.generatedGeometryWorker} B; asset-geometry-worker.js ${b.assetGeometryWorker} B; modeling worker ${b.modelingWorker} B (${source}).`);
  }
}
if (noise) {
  out.push(`\n## Noise floor (two identical runs)\n\nPer-image mean absolute difference: max ${noise.mad.max}/255, mean ${noise.mad.mean}/255 over ${noise.mad.images} images.\n\n| metric | captures | max relative | mean relative | worst capture | delta bar |\n| --- | ---: | ---: | ---: | --- | ---: |`);
  for (const [k, v] of Object.entries(noise.perMetric)) out.push(`| ${k} | ${v.n} | ${pct(v.maxRel)} | ${pct(v.meanRel)} | ${v.worst ?? "–"} | ${pct(deltaThreshold(noise, k))} |`);
  if (noise.summary) {
    const groups = Object.keys(noise.summary);
    const names = [...new Set(groups.flatMap((g) => Object.keys(noise.summary[g])))];
    out.push(`
Summary-median noise (what summary deltas are judged on; bar = max(3 x noise, 5%)):

| metric | ${groups.join(" | ")} |
| --- | ${groups.map(() => "---:").join(" | ")} |`);
    for (const name of names) out.push(`| ${name} | ${groups.map((g) => pct(noise.summary[g][name])).join(" | ")} |`);
  }
}
if (perfMetrics?.perf) out.push(`\n## Perf\n\n${perfMetrics.perf.seconds} s orbit and ${perfMetrics.perf.seconds} s play; ${perfMetrics.perf.concurrency} lane(s); ${perfMetrics.perf.seconds_total} s total.\n\n${perfTable(perfMetrics.perf)}`);
if (perfMetrics?.export) {
  const e = perfMetrics.export;
  out.push(`\n## Export smoke\n\n${e.pass ? "PASS" : "FAIL"}: ${e.pageErrors} page errors; runtime.js ${e.runtimeJs?.bytes} B (sha256 ${e.runtimeJs?.sha256?.slice(0, 16)}), identical to the committed file: ${e.runtimeMatchesCommitted}. Shots: ${Object.values(e.viewports).flatMap((v) => v.shots).join(", ")}.`);
}
console.log(out.join("\n"));
