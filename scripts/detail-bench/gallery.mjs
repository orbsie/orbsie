/**
 * Detail bench comparison: metric deltas against a baseline, judged against
 * the baseline's measured noise floor, and a static gallery.html with a
 * before/after slider, edge heat maps and the delta table. --blind adds
 * blind/index.html: 20 randomized before/after pairs whose images are copied
 * under opaque names, with the answer key in a separate blind-key.json.
 *
 * Usable on its own:
 *   node scripts/detail-bench/gallery.mjs --before DIR --after DIR [--out DIR] [--blind]
 */
import { randomInt } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Metrics where a higher value means more visible detail. */
export const DETAIL_METRICS = ["E_half", "E_full", "HB", "V", "S", "concavity", "C", "band_E_half", "band_HB"];
/**
 * Metrics where higher is worse. Raw flicker F is not one of them: it tracks
 * edge density (r = 0.94 with E_full over the baseline captures), so more
 * real detail raises it. F_edge = F / E_full (flicker per unit of edge
 * density, r = -0.12 with E_full) is judged instead; F is reported as up/down.
 */
export const LOWER_IS_BETTER = ["blobIndex", "F_edge"];
/** Smallest relative change that can count, whatever the noise. */
export const MIN_RELATIVE_DELTA = 0.05;

/**
 * Relative deltas divide by max(|before|, floor). Share metrics sit at or
 * near 0 on many captures (98 of 216 baseline captures have blobIndex 0), and
 * a raw relative change from 0 is unbounded. Each floor is about the
 * baseline's 5th percentile, or for blobIndex the scale at which the 5% bar
 * means one percentage point of object pixels.
 */
export const METRIC_SCALE_FLOOR = {
  E_half: 0.01,
  E_full: 0.005,
  HB: 0.005,
  V: 0.05,
  S: 1,
  concavity: 0.02,
  C: 1,
  F: 0.01,
  F_edge: 0.5,
  blobIndex: 0.2,
  band_E_half: 0.003,
  band_HB: 0.002,
  avatarCssHeight: 5,
  wallTopFront: 0.1,
  objectPixels: 100,
};

/** Derived metrics without their own recorded noise: the sum of their parts' relative noise. */
const DERIVED_NOISE = { F_edge: ["F", "E_full"] };

function noiseOf(noise, metric, group) {
  const summary = group !== undefined ? noise?.summary?.[group]?.[metric] : undefined;
  if (summary !== undefined && summary !== null) return summary;
  const perCapture = noise?.perMetric?.[metric]?.maxRel;
  if (perCapture !== undefined && perCapture !== null) return perCapture;
  const parts = DERIVED_NOISE[metric];
  return parts ? parts.reduce((sum, part) => sum + noiseOf(noise, part, group), 0) : 0;
}

/**
 * The bar a relative delta must clear: max(3 x noise, 5%). With a summary
 * group the noise is that group's median-to-median noise; otherwise the
 * largest per-capture noise of the metric.
 */
export function deltaThreshold(noise, metric, group) {
  return Math.max(3 * noiseOf(noise, metric, group), MIN_RELATIVE_DELTA);
}

/** Zero-safe relative change: (after - before) / max(|before|, the metric's floor). */
export function relativeChange(metric, before, after) {
  if (before === null || after === null || before === undefined || after === undefined) return null;
  if (!Number.isFinite(before) || !Number.isFinite(after)) return null;
  const scale = Math.max(Math.abs(before), METRIC_SCALE_FLOOR[metric] ?? 1e-6);
  return (after - before) / scale;
}

/** Symmetric zero-safe relative difference of two runs (noise estimates). */
export function relativeDifference(metric, a, b) {
  return Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), METRIC_SCALE_FLOOR[metric] ?? 1e-6);
}

function verdict(metric, relative, threshold) {
  if (relative === null) return "n/a";
  if (Math.abs(relative) <= threshold) return "within noise";
  const better = LOWER_IS_BETTER.includes(metric) ? relative < 0 : relative > 0;
  if (DETAIL_METRICS.includes(metric) || LOWER_IS_BETTER.includes(metric)) return better ? "better" : "worse";
  return relative > 0 ? "up" : "down";
}

const round4 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : +v.toFixed(4));

/** Headline metrics of one capture: the values deltas and noise are judged on. */
export function headlineOf(m) {
  const F = m.F ?? null;
  const E_full = m.objects?.E_full ?? null;
  return {
    E_half: m.objects?.E_half ?? null,
    E_full,
    HB: m.objects?.HB ?? null,
    V: m.objects?.V ?? null,
    S: m.objects?.S ?? null,
    concavity: m.objects?.concavity ?? null,
    C: m.objects?.C ?? null,
    F,
    F_edge: F !== null && E_full ? round4(F / E_full) : null,
    blobIndex: m.blobIndex ?? null,
    band_E_half: m.terrainBand?.E_half ?? null,
    band_HB: m.terrainBand?.HB ?? null,
    avatarCssHeight: m.avatarCssHeight ?? null,
    wallTopFront: m.wallTopFront?.ratio ?? null,
    objectPixels: m.objects?.pixels ?? null,
  };
}

export function headlineRows(metrics) {
  const rows = {};
  for (const [world, vps] of Object.entries(metrics.visual?.worlds ?? {}))
    for (const [vp, data] of Object.entries(vps))
      for (const [cam, m] of Object.entries(data.cameras ?? {})) rows[`${world}/${vp}/${cam}`] = headlineOf(m);
  return rows;
}

export const SUMMARY_METRICS = ["E_half", "E_full", "HB", "V", "S", "concavity", "C", "F", "F_edge", "blobIndex", "band_E_half", "avatarCssHeight"];

const medianOf = (values) => {
  const s = values.filter((x) => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = (s.length - 1) / 2;
  return +((s[Math.floor(m)] + s[Math.ceil(m)]) / 2).toFixed(4);
};

/**
 * Medians per viewport over all cameras and over zoom plus play cameras,
 * computed only on the given capture keys (world/viewport/camera).
 */
export function summarizeCaptures(rows, keys) {
  /** @type {Record<string, Record<string, number | null>>} */
  const out = {};
  const viewports = [...new Set(keys.map((k) => k.split("/")[1]))].sort();
  for (const vp of viewports)
    for (const group of ["all", "play+zoom"]) {
      const picked = keys.filter((k) => {
        const [, v, cam] = k.split("/");
        return v === vp && (group === "all" || cam === "zoom" || cam.startsWith("play"));
      });
      out[`${vp}/${group}`] = Object.fromEntries(SUMMARY_METRICS.map((m) => [m, medianOf(picked.map((k) => rows[k][m]))]));
    }
  return out;
}

/**
 * Compares two metrics.json documents. noise is the baseline's noise.json.
 * Summary medians are recomputed on the captures both runs have, so a run
 * over a subset of worlds or cameras compares like with like.
 */
export function compareRuns(before, after, noise) {
  const a = headlineRows(before);
  const b = headlineRows(after);
  const common = Object.keys(b).filter((key) => a[key]);
  const summaryBefore = summarizeCaptures(a, common);
  const summaryAfter = summarizeCaptures(b, common);
  /** @type {Record<string, Record<string, any>>} */
  const summary = {};
  for (const [key, metrics] of Object.entries(summaryAfter)) {
    summary[key] = {};
    for (const [metric, value] of Object.entries(metrics)) {
      const base = summaryBefore[key]?.[metric] ?? null;
      const relative = relativeChange(metric, base, value);
      const threshold = deltaThreshold(noise, metric, key);
      summary[key][metric] = {
        before: base,
        after: value,
        absolute: relative === null ? null : round4(value - base),
        relative: relative === null ? null : +relative.toFixed(4),
        threshold: +threshold.toFixed(4),
        verdict: verdict(metric, relative, threshold),
      };
    }
  }
  /** @type {Record<string, Record<string, any>>} */
  const captures = {};
  for (const key of common) {
    captures[key] = {};
    for (const [metric, value] of Object.entries(b[key])) {
      const relative = relativeChange(metric, a[key][metric], value);
      if (relative === null) continue;
      captures[key][metric] = {
        before: a[key][metric],
        after: value,
        absolute: round4(value - a[key][metric]),
        relative: +relative.toFixed(4),
        significant: Math.abs(relative) > deltaThreshold(noise, metric),
      };
    }
  }
  const structural = {};
  for (const [field, value] of Object.entries(after.structural?.aggregate ?? {}))
    if (typeof value === "number") structural[field] = { before: before.structural?.aggregate?.[field] ?? null, after: value };
  const perf = {};
  for (const [world, profiles] of Object.entries(after.perf?.worlds ?? {}))
    for (const [profile, r] of Object.entries(profiles)) {
      const base = before.perf?.worlds?.[world]?.[profile];
      perf[`${world}/${profile}`] = {
        orbitP95: { before: base?.orbit?.p95 ?? null, after: r.orbit?.p95 ?? null },
        playP95: { before: base?.play?.p95 ?? null, after: r.play?.p95 ?? null },
        triangles: { before: base?.orbit?.triangles?.p50 ?? null, after: r.orbit?.triangles?.p50 ?? null },
        drawCalls: { before: base?.orbit?.drawCalls?.p50 ?? null, after: r.orbit?.drawCalls?.p50 ?? null },
      };
    }
  const counts = { better: 0, worse: 0, "within noise": 0 };
  for (const metrics of Object.values(summary)) for (const m of Object.values(metrics)) if (m.verdict in counts) counts[m.verdict]++;
  return {
    rule: `A delta counts only if |relative| > max(3 x noise, ${MIN_RELATIVE_DELTA * 100}%) (summary: median-to-median noise; captures: per-capture noise). Relative deltas divide by max(|before|, a per-metric floor), so changes from 0 stay finite.`,
    compared: { captures: common.length, onlyBefore: Object.keys(a).length - common.length, onlyAfter: Object.keys(b).length - common.length },
    before: { createdAt: before.createdAt, commit: before.target?.commit ?? null },
    after: { createdAt: after.createdAt, commit: after.target?.commit ?? null },
    counts,
    summary,
    captures,
    structural,
    perf,
    bundle: bundleDelta(before.bundle, after.bundle),
  };
}

const BUNDLE_KEYS = ["runtimeJs", "runtimeCss", "generatedGeometryWorker", "assetGeometryWorker", "assetStandaloneWorker", "modelingWorker"];

/**
 * Bundle byte deltas, only when the candidate's sizes come from a fresh
 * build-player run. Committed sizes are not a candidate's bundle (packages
 * do not commit public/player), so they get a note instead of a 0 B delta.
 * A baseline without a source label recorded its committed files; at
 * 709e50ce those are byte-identical to a fresh build (baseline-perf/export.json).
 */
export function bundleDelta(before, after) {
  /** @type {Record<string, any>} */
  const out = { before: before ?? null, after: after ?? null, beforeSource: before ? before.source ?? "committed" : null, afterSource: after?.source ?? null };
  if (!after || after.source !== "built") {
    out.note = "No fresh build in the candidate run (sizes are committed files or absent); run with --profile bundle for a real delta.";
    return out;
  }
  if (after.build?.exitCode !== 0) out.note = `build-player exited ${after.build?.exitCode}: the candidate's player is over budget or broken.`;
  if (!before) return out;
  out.deltaBytes = {};
  for (const key of BUNDLE_KEYS)
    if (typeof before[key] === "number" && typeof after[key] === "number") out.deltaBytes[key] = after[key] - before[key];
  return out;
}

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (v) => (v === null || v === undefined ? "–" : typeof v === "number" ? (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3)) : esc(v));
const pct = (v) => (v === null || v === undefined ? "–" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(1)}%`);

const CAMERA_ORDER = ["overview", "zoom", "focus-1", "focus-2", "focus-3", "play-start", "play-walk"];
const VIEWPORT_ORDER = ["desktop", "phone"];

/** Captures in corpus order, then viewport, then camera. */
function listImages(metrics) {
  const out = [];
  const worlds = metrics.visual?.worlds ?? {};
  const order = (metrics.corpus ?? []).map((c) => c.name);
  const names = Object.keys(worlds).sort((a, b) => (order.indexOf(a) + 1 || 1e9) - (order.indexOf(b) + 1 || 1e9) || a.localeCompare(b));
  const rank = (list, value) => (list.indexOf(value) + 1 || 1e9);
  for (const world of names)
    for (const vp of Object.keys(worlds[world]).sort((a, b) => rank(VIEWPORT_ORDER, a) - rank(VIEWPORT_ORDER, b)))
      for (const cam of Object.keys(worlds[world][vp].cameras ?? {}).sort((a, b) => rank(CAMERA_ORDER, a) - rank(CAMERA_ORDER, b)))
        out.push({ world, vp, cam });
  return out;
}

const STYLE = `body{font:14px/1.45 system-ui,sans-serif;margin:0;background:#101214;color:#e8ecef}
header{padding:16px 24px;border-bottom:1px solid #2a2f35}h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:24px 24px 8px}
.meta{color:#9aa5b1}table{border-collapse:collapse;margin:0 24px 16px;font-variant-numeric:tabular-nums}
td,th{padding:3px 8px;border-bottom:1px solid #22272d;text-align:right}th:first-child,td:first-child{text-align:left}
.better{color:#6fd38a}.worse{color:#ff7b72}.noise{color:#7d8590}
.grid{display:flex;flex-wrap:wrap;gap:16px;padding:0 24px 24px}.card{background:#171a1e;border:1px solid #2a2f35;border-radius:8px;padding:8px}
.card h3{font-size:13px;margin:0 0 6px;font-weight:600}.cmp{position:relative;display:inline-block;line-height:0;user-select:none}
.cmp img{max-width:min(720px,90vw);max-height:70vh;height:auto;display:block}.cmp .after{position:absolute;inset:0;overflow:hidden;width:50%;border-right:2px solid #fff}
.cmp .after img{max-width:none}.cmp input{position:absolute;left:0;right:0;bottom:4px;width:100%;margin:0}
.heat{display:flex;gap:6px;margin-top:6px}.heat img{max-width:calc(min(720px,90vw)/2 - 3px);max-height:35vh;height:auto}
.tag{display:inline-block;font-size:11px;color:#9aa5b1;margin-left:6px}nav{padding:8px 24px}select{background:#171a1e;color:#e8ecef;border:1px solid #2a2f35}`;

const SLIDER_SCRIPT = `for(const c of document.querySelectorAll('.cmp')){const a=c.querySelector('.after'),i=c.querySelector('input'),img=c.querySelector('.before img');
const sync=()=>{a.style.width=i.value+'%';a.querySelector('img').style.width=img.getBoundingClientRect().width+'px'};i.addEventListener('input',sync);img.complete?sync():img.addEventListener('load',sync);addEventListener('resize',sync)}
const f=document.getElementById('filter');if(f)f.addEventListener('change',()=>{for(const c of document.querySelectorAll('.card'))c.hidden=f.value&&!c.dataset.key.includes(f.value)});`;

/**
 * Copy the images and heat maps a page shows from dir into out/<label>/, so
 * the output directory is self-contained and can be shared or moved.
 */
async function localCopies(dir, out, label, images) {
  if (resolve(dir) === resolve(out)) return dir;
  const target = join(out, label);
  await rm(target, { recursive: true, force: true });
  for (const { world, vp, cam } of images)
    for (const kind of ["images", "heat"]) {
      const file = join(kind, world, vp, `${cam}.webp`);
      if (!existsSync(join(dir, file))) continue;
      await mkdir(join(target, kind, world, vp), { recursive: true });
      await copyFile(join(dir, file), join(target, file));
    }
  return target;
}

/**
 * Writes gallery.html into out. With afterDir it shows before/after sliders
 * and the delta table; without it, the baseline images and heat maps alone.
 * Images from directories outside out are copied into out/before (and
 * out/after), so the gallery works wherever out is opened.
 *
 * @param {{ beforeDir: string, afterDir?: string, deltas?: any, out: string, blind?: boolean, title?: string }} options
 */
export async function writeGallery({ beforeDir, afterDir, deltas, out, blind = false, title = "" }) {
  await mkdir(out, { recursive: true });
  const before = JSON.parse(await readFile(join(beforeDir, "metrics.json"), "utf8"));
  const after = afterDir ? JSON.parse(await readFile(join(afterDir, "metrics.json"), "utf8")) : null;
  const rel = (dir, ...parts) => relative(out, join(dir, ...parts)).split("\\").join("/");
  const images = listImages(after ?? before);
  const noise = existsSync(join(beforeDir, "noise.json")) ? JSON.parse(await readFile(join(beforeDir, "noise.json"), "utf8")) : null;
  const shownBefore = await localCopies(beforeDir, out, "before", images);
  const shownAfter = afterDir ? await localCopies(afterDir, out, "after", images) : undefined;
  const parts = [`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title || "Detail bench gallery")}</title><style>${STYLE}</style></head><body>`];
  parts.push(`<header><h1>${esc(title || (after ? "Detail bench: before / after" : "Detail bench baseline"))}</h1><div class="meta">before: ${esc(before.target?.commit?.slice(0, 10) ?? before.target?.origin)} (${esc(before.createdAt)})${after ? ` · after: ${esc(after.target?.commit?.slice(0, 10) ?? after.target?.origin)} (${esc(after.createdAt)})` : ""} · renderer ${esc(before.renderer)}</div>${deltas ? `<div class="meta">${esc(deltas.rule)} Better ${deltas.counts.better} · worse ${deltas.counts.worse} · within noise ${deltas.counts["within noise"]}</div>` : ""}</header>`);
  if (deltas) {
    parts.push(`<h2>Summary deltas (medians per viewport)</h2><table><tr><th>group</th><th>metric</th><th>before</th><th>after</th><th>abs delta</th><th>delta</th><th>noise bar</th><th>verdict</th></tr>`);
    for (const [key, metrics] of Object.entries(deltas.summary))
      for (const [metric, d] of Object.entries(metrics)) {
        const cls = d.verdict === "better" ? "better" : d.verdict === "worse" ? "worse" : "noise";
        parts.push(`<tr><td>${esc(key)}</td><td>${esc(metric)}</td><td>${fmt(d.before)}</td><td>${fmt(d.after)}</td><td>${d.absolute === null || d.absolute === undefined ? "–" : `${d.absolute > 0 ? "+" : ""}${fmt(d.absolute)}`}</td><td class="${cls}">${pct(d.relative)}</td><td>±${pct(d.threshold).replace("+", "")}</td><td class="${cls}">${esc(d.verdict)}</td></tr>`);
      }
    parts.push(`</table><div class="meta" style="margin:0 24px">F (raw flicker) rises with real edge detail, so it is reported up/down; F_edge = F / E_full is the flicker judged better or worse.</div>`);
    if (deltas.bundle) {
      const b = deltas.bundle;
      parts.push(`<h2>Bundle</h2>`);
      if (b.deltaBytes)
        parts.push(`<table><tr><th>file</th><th>before B</th><th>after B</th><th>delta B</th></tr>${Object.entries(b.deltaBytes).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${fmt(b.before?.[k])}</td><td>${fmt(b.after?.[k])}</td><td>${v > 0 ? "+" : ""}${v}</td></tr>`).join("")}</table>`);
      if (b.note) parts.push(`<div class="meta" style="margin:0 24px">${esc(b.note)}</div>`);
    }
    if (Object.keys(deltas.perf ?? {}).length) {
      parts.push(`<h2>Performance</h2><table><tr><th>world/profile</th><th>orbit p95 ms</th><th>play p95 ms</th><th>triangles p50</th><th>draw calls p50</th></tr>`);
      for (const [key, p] of Object.entries(deltas.perf))
        parts.push(`<tr><td>${esc(key)}</td>${["orbitP95", "playP95", "triangles", "drawCalls"].map((k) => `<td>${fmt(p[k].before)} → ${fmt(p[k].after)}</td>`).join("")}</tr>`);
      parts.push(`</table>`);
    }
  } else if (noise) {
    parts.push(`<h2>Noise floor (two identical runs)</h2><table><tr><th>metric</th><th>captures</th><th>max relative</th><th>mean relative</th><th>delta bar</th></tr>`);
    for (const [metric, n] of Object.entries(noise.perMetric))
      parts.push(`<tr><td>${esc(metric)}</td><td>${n.n}</td><td>${pct(n.maxRel).replace("+", "")}</td><td>${pct(n.meanRel).replace("+", "")}</td><td>±${pct(deltaThreshold(noise, metric)).replace("+", "")}</td></tr>`);
    parts.push(`</table><div class="meta" style="margin:0 24px">Per-image mean absolute difference: max ${fmt(noise.mad.max)}/255, mean ${fmt(noise.mad.mean)}/255 over ${noise.mad.images} images.</div>`);
    if (noise.summary) {
      const groups = Object.keys(noise.summary);
      const names = [...new Set(groups.flatMap((g) => Object.keys(noise.summary[g])))];
      parts.push(`<h2>Summary-median noise</h2><table><tr><th>metric</th>${groups.map((g) => `<th>${esc(g)}</th>`).join("")}</tr>`);
      for (const name of names) parts.push(`<tr><td>${esc(name)}</td>${groups.map((g) => `<td>${pct(noise.summary[g][name]).replace("+", "")}</td>`).join("")}</tr>`);
      parts.push(`</table>`);
    }
  }
  const worlds = [...new Set(images.map((i) => i.world))];
  parts.push(`<nav>Filter <select id="filter"><option value="">all</option>${worlds.map((w) => `<option>${esc(w)}/</option>`).join("")}<option>/desktop/</option><option>/phone/</option></select></nav><div class="grid">`);
  for (const { world, vp, cam } of images) {
    const key = `${world}/${vp}/${cam}`;
    const img = `images/${world}/${vp}/${cam}.webp`;
    const heat = `heat/${world}/${vp}/${cam}.webp`;
    const m = (after ?? before).visual.worlds[world][vp].cameras[cam];
    const d = deltas?.captures?.[key];
    const tags = d
      ? ["E_half", "HB", "S", "F_edge", "blobIndex"].map((k) => (d[k] ? `<span class="tag ${d[k].significant ? (verdict(k, d[k].relative, 0) === "better" ? "better" : "worse") : "noise"}">${k} ${pct(d[k].relative)}</span>` : "")).join("")
      : `<span class="tag">E½ ${fmt(m.objects?.E_half)} HB ${fmt(m.objects?.HB)} S ${fmt(m.objects?.S)} blob ${fmt(m.blobIndex)}</span>`;
    parts.push(`<div class="card" data-key="${esc(key)}/"><h3>${esc(key)}${tags}</h3>`);
    if (after)
      parts.push(`<div class="cmp"><div class="before"><img loading="lazy" src="${esc(rel(shownBefore, img))}" alt="before"></div><div class="after"><img loading="lazy" src="${esc(rel(shownAfter, img))}" alt="after"></div><input type="range" min="0" max="100" value="50" aria-label="before/after"></div><div class="meta">left of the line: after · right: before · heat maps: before, after</div>`);
    else parts.push(`<div class="cmp-single"><img loading="lazy" style="max-width:min(720px,90vw);max-height:70vh;height:auto" src="${esc(rel(shownBefore, img))}" alt="${esc(key)}"></div>`);
    const heats = [[shownBefore, "before"], ...(after ? [[shownAfter, "after"]] : [])].filter(([dir]) => existsSync(join(dir, heat)));
    if (heats.length) parts.push(`<div class="heat">${heats.map(([dir, label]) => `<img loading="lazy" src="${esc(rel(dir, heat))}" alt="edge heat ${label}" title="edge heat ${label}">`).join("")}</div>`);
    parts.push(`</div>`);
  }
  parts.push(`</div><script>${SLIDER_SCRIPT}</script></body></html>`);
  await writeFile(join(out, "gallery.html"), parts.join("\n"));
  if (blind && after) await writeBlind({ beforeDir, afterDir, images, out });
}

const pad2 = (n) => String(n).padStart(2, "0");
// The blind page carries no gallery classes (no "before"/"after" anywhere in its source).
const BLIND_STYLE = `body{font:14px/1.45 system-ui,sans-serif;margin:0;background:#101214;color:#e8ecef}
header{padding:16px 24px;border-bottom:1px solid #2a2f35}h1{font-size:20px;margin:0 0 4px}.meta{color:#9aa5b1}
.grid{display:flex;flex-wrap:wrap;gap:16px;padding:16px 24px}.card{background:#171a1e;border:1px solid #2a2f35;border-radius:8px;padding:8px}
.card h3{font-size:13px;margin:0 0 6px;font-weight:600}`;

/**
 * 20 randomized pairs in out/blind/: each pair's two images are copied as
 * pair-NN-a.webp and pair-NN-b.webp, so neither the page, its source nor
 * the image URLs say which side is the baseline. The answer key is
 * out/blind-key.json, outside the folder, which can be shared on its own.
 */
export async function writeBlind({ beforeDir, afterDir, images, out, pairs = 20 }) {
  const imageOf = ({ world, vp, cam }) => join("images", world, vp, `${cam}.webp`);
  const pool = images.filter((p) => p.cam !== "play-walk" && existsSync(join(beforeDir, imageOf(p))) && existsSync(join(afterDir, imageOf(p))));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picks = pool.slice(0, Math.min(pairs, pool.length)).map((p) => ({ ...p, afterOn: randomInt(2) ? "a" : "b" }));
  const dir = join(out, "blind");
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const key = [];
  const html = [`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Blind A/B</title><style>${BLIND_STYLE}.pair{display:flex;gap:8px}.pair figure{margin:0}.pair img{width:min(46vw,720px);height:auto;display:block}.pair figcaption{color:#9aa5b1;font-size:12px;padding-top:2px}</style></head><body><header><h1>Blind A/B: which image is more detailed and less blobby?</h1><div class="meta">For each pair write A, B or same. Keep the answer key closed until you are done.</div></header><div class="grid">`];
  for (const [n, p] of picks.entries()) {
    const files = { a: `pair-${pad2(n + 1)}-a.webp`, b: `pair-${pad2(n + 1)}-b.webp` };
    const afterFile = files[p.afterOn];
    const beforeFile = files[p.afterOn === "a" ? "b" : "a"];
    await copyFile(join(afterDir, imageOf(p)), join(dir, afterFile));
    await copyFile(join(beforeDir, imageOf(p)), join(dir, beforeFile));
    html.push(`<div class="card"><h3>Pair ${n + 1}</h3><div class="pair"><figure><img src="${files.a}" alt="A"><figcaption>A</figcaption></figure><figure><img src="${files.b}" alt="B"><figcaption>B</figcaption></figure></div></div>`);
    key.push({ pair: n + 1, capture: `${p.world}/${p.vp}/${p.cam}`, after: p.afterOn.toUpperCase(), files });
  }
  html.push(`</div></body></html>`);
  await writeFile(join(dir, "index.html"), html.join("\n"));
  await writeFile(join(out, "blind-key.json"), JSON.stringify({ sheet: "blind/index.html", note: "after = the candidate's image; the other side is the baseline.", pairs: key }, null, 1));
  return { dir, pairs: key.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(
    process.argv.slice(2).reduce((acc, arg, i, all) => {
      if (arg.startsWith("--")) acc.push([arg.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]);
      return acc;
    }, []),
  );
  if (!args.before) {
    console.error("Usage: node scripts/detail-bench/gallery.mjs --before DIR [--after DIR] [--out DIR] [--blind]");
    process.exit(2);
  }
  const beforeDir = resolve(args.before);
  const afterDir = args.after ? resolve(args.after) : undefined;
  const out = resolve(args.out ?? afterDir ?? beforeDir);
  let deltas;
  if (afterDir) {
    const before = JSON.parse(await readFile(join(beforeDir, "metrics.json"), "utf8"));
    const after = JSON.parse(await readFile(join(afterDir, "metrics.json"), "utf8"));
    const noise = existsSync(join(beforeDir, "noise.json")) ? JSON.parse(await readFile(join(beforeDir, "noise.json"), "utf8")) : null;
    deltas = compareRuns(before, after, noise);
    await writeFile(join(out, "deltas.json"), JSON.stringify(deltas, null, 1));
  }
  await writeGallery({ beforeDir, afterDir, deltas, out, blind: Boolean(args.blind) });
  console.log(join(out, "gallery.html"));
}
