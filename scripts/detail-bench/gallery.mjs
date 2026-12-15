/**
 * Detail bench comparison: metric deltas against a baseline, judged against
 * the baseline's measured noise floor, and a static gallery.html with a
 * before/after slider, edge heat maps and the delta table. --blind adds
 * blind.html: 20 randomized before/after pairs with the answer key in a
 * separate blind-key.json.
 *
 * Usable on its own:
 *   node scripts/detail-bench/gallery.mjs --before DIR --after DIR [--out DIR] [--blind]
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Metrics where a higher value means more visible detail. */
export const DETAIL_METRICS = ["E_half", "E_full", "HB", "V", "S", "concavity", "C", "band_E_half", "band_HB"];
/** Metrics where higher is worse. */
export const LOWER_IS_BETTER = ["blobIndex", "F"];
/** Smallest relative change that can count, whatever the noise. */
export const MIN_RELATIVE_DELTA = 0.05;

/**
 * The bar a relative delta must clear: max(3 x noise, 5%). With a summary
 * group the noise is that group's median-to-median noise; otherwise the
 * largest per-capture noise of the metric.
 */
export function deltaThreshold(noise, metric, group) {
  const rel = group !== undefined && noise?.summary?.[group]?.[metric] !== undefined
    ? noise.summary[group][metric]
    : (noise?.perMetric?.[metric]?.maxRel ?? 0);
  return Math.max(3 * rel, MIN_RELATIVE_DELTA);
}

function relativeDelta(before, after) {
  if (before === null || after === null || before === undefined || after === undefined) return null;
  if (!Number.isFinite(before) || !Number.isFinite(after)) return null;
  const scale = Math.max(Math.abs(before), 1e-6);
  return (after - before) / scale;
}

function verdict(metric, relative, threshold) {
  if (relative === null) return "n/a";
  if (Math.abs(relative) <= threshold) return "within noise";
  const better = LOWER_IS_BETTER.includes(metric) ? relative < 0 : relative > 0;
  if (DETAIL_METRICS.includes(metric) || LOWER_IS_BETTER.includes(metric)) return better ? "better" : "worse";
  return relative > 0 ? "up" : "down";
}

function headlineRows(metrics) {
  const rows = {};
  for (const [world, vps] of Object.entries(metrics.visual?.worlds ?? {}))
    for (const [vp, data] of Object.entries(vps))
      for (const [cam, m] of Object.entries(data.cameras ?? {}))
        rows[`${world}/${vp}/${cam}`] = {
          E_half: m.objects?.E_half ?? null,
          E_full: m.objects?.E_full ?? null,
          HB: m.objects?.HB ?? null,
          V: m.objects?.V ?? null,
          S: m.objects?.S ?? null,
          concavity: m.objects?.concavity ?? null,
          C: m.objects?.C ?? null,
          F: m.F ?? null,
          blobIndex: m.blobIndex ?? null,
          band_E_half: m.terrainBand?.E_half ?? null,
          band_HB: m.terrainBand?.HB ?? null,
          avatarCssHeight: m.avatarCssHeight ?? null,
          wallTopFront: m.wallTopFront?.ratio ?? null,
        };
  return rows;
}

export const SUMMARY_METRICS = ["E_half", "E_full", "HB", "V", "S", "concavity", "C", "F", "blobIndex", "band_E_half", "avatarCssHeight"];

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
      const relative = relativeDelta(base, value);
      const threshold = deltaThreshold(noise, metric, key);
      summary[key][metric] = {
        before: base,
        after: value,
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
      const relative = relativeDelta(a[key][metric], value);
      if (relative === null) continue;
      captures[key][metric] = { before: a[key][metric], after: value, relative: +relative.toFixed(4), significant: Math.abs(relative) > deltaThreshold(noise, metric) };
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
    rule: `A delta counts only if |relative| > max(3 x noise, ${MIN_RELATIVE_DELTA * 100}%) (summary: median-to-median noise; captures: per-capture noise).`,
    compared: { captures: common.length, onlyBefore: Object.keys(a).length - common.length, onlyAfter: Object.keys(b).length - common.length },
    before: { createdAt: before.createdAt, commit: before.target?.commit ?? null },
    after: { createdAt: after.createdAt, commit: after.target?.commit ?? null },
    counts,
    summary,
    captures,
    structural,
    perf,
    bundle: { before: before.bundle ?? null, after: after.bundle ?? null },
  };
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
 * Writes gallery.html into out. With afterDir it shows before/after sliders
 * and the delta table; without it, the baseline images and heat maps alone.
 */
export async function writeGallery({ beforeDir, afterDir, deltas, out, blind = false, title }) {
  await mkdir(out, { recursive: true });
  const before = JSON.parse(await readFile(join(beforeDir, "metrics.json"), "utf8"));
  const after = afterDir ? JSON.parse(await readFile(join(afterDir, "metrics.json"), "utf8")) : null;
  const rel = (dir, ...parts) => relative(out, join(dir, ...parts)).split("\\").join("/");
  const images = listImages(after ?? before);
  const noise = existsSync(join(beforeDir, "noise.json")) ? JSON.parse(await readFile(join(beforeDir, "noise.json"), "utf8")) : null;
  const parts = [`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title ?? "Detail bench gallery")}</title><style>${STYLE}</style></head><body>`];
  parts.push(`<header><h1>${esc(title ?? (after ? "Detail bench: before / after" : "Detail bench baseline"))}</h1><div class="meta">before: ${esc(before.target?.commit?.slice(0, 10) ?? before.target?.origin)} (${esc(before.createdAt)})${after ? ` · after: ${esc(after.target?.commit?.slice(0, 10) ?? after.target?.origin)} (${esc(after.createdAt)})` : ""} · renderer ${esc(before.renderer)}</div>${deltas ? `<div class="meta">${esc(deltas.rule)} Better ${deltas.counts.better} · worse ${deltas.counts.worse} · within noise ${deltas.counts["within noise"]}</div>` : ""}</header>`);
  if (deltas) {
    parts.push(`<h2>Summary deltas (medians per viewport)</h2><table><tr><th>group</th><th>metric</th><th>before</th><th>after</th><th>delta</th><th>noise bar</th><th>verdict</th></tr>`);
    for (const [key, metrics] of Object.entries(deltas.summary))
      for (const [metric, d] of Object.entries(metrics)) {
        const cls = d.verdict === "better" ? "better" : d.verdict === "worse" ? "worse" : "noise";
        parts.push(`<tr><td>${esc(key)}</td><td>${esc(metric)}</td><td>${fmt(d.before)}</td><td>${fmt(d.after)}</td><td class="${cls}">${pct(d.relative)}</td><td>±${pct(d.threshold).replace("+", "")}</td><td class="${cls}">${esc(d.verdict)}</td></tr>`);
      }
    parts.push(`</table>`);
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
      ? ["E_half", "HB", "S", "blobIndex"].map((k) => (d[k] ? `<span class="tag ${d[k].significant ? (verdict(k, d[k].relative, 0) === "better" ? "better" : "worse") : "noise"}">${k} ${pct(d[k].relative)}</span>` : "")).join("")
      : `<span class="tag">E½ ${fmt(m.objects?.E_half)} HB ${fmt(m.objects?.HB)} S ${fmt(m.objects?.S)} blob ${fmt(m.blobIndex)}</span>`;
    parts.push(`<div class="card" data-key="${esc(key)}/"><h3>${esc(key)}${tags}</h3>`);
    if (after)
      parts.push(`<div class="cmp"><div class="before"><img loading="lazy" src="${esc(rel(beforeDir, img))}" alt="before"></div><div class="after"><img loading="lazy" src="${esc(rel(afterDir, img))}" alt="after"></div><input type="range" min="0" max="100" value="50" aria-label="before/after"></div><div class="meta">left of the line: after · right: before · heat maps: before, after</div>`);
    else parts.push(`<div class="cmp-single"><img loading="lazy" style="max-width:min(720px,90vw);max-height:70vh;height:auto" src="${esc(rel(beforeDir, img))}" alt="${esc(key)}"></div>`);
    const heats = [[beforeDir, "before"], ...(after ? [[afterDir, "after"]] : [])].filter(([dir]) => existsSync(join(dir, heat)));
    if (heats.length) parts.push(`<div class="heat">${heats.map(([dir, label]) => `<img loading="lazy" src="${esc(rel(dir, heat))}" alt="edge heat ${label}" title="edge heat ${label}">`).join("")}</div>`);
    parts.push(`</div>`);
  }
  parts.push(`</div><script>${SLIDER_SCRIPT}</script></body></html>`);
  await writeFile(join(out, "gallery.html"), parts.join("\n"));
  if (blind && after) await writeBlind({ beforeDir, afterDir, images, out, rel });
}

/** 20 randomized pairs; which side is "after" is only in blind-key.json. */
async function writeBlind({ beforeDir, afterDir, images, out, rel }) {
  const pool = images.filter(({ cam }) => cam !== "play-walk");
  const random = (n) => randomBytes(4).readUInt32LE(0) % n;
  const picks = [];
  const used = new Set();
  while (picks.length < Math.min(20, pool.length)) {
    const i = random(pool.length);
    if (used.has(i)) continue;
    used.add(i);
    picks.push({ ...pool[i], afterOn: random(2) ? "left" : "right" });
  }
  const html = [`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Detail bench blind A/B</title><style>${STYLE}.pair{display:flex;gap:8px}.pair img{width:min(46vw,720px);height:auto}</style></head><body><header><h1>Blind A/B: which image is more detailed and less blobby?</h1><div class="meta">For each pair write L, R or same. The answer key is in blind-key.json; do not open it until you are done.</div></header><div class="grid">`];
  picks.forEach((p, n) => {
    const img = `images/${p.world}/${p.vp}/${p.cam}.webp`;
    const [left, right] = p.afterOn === "left" ? [afterDir, beforeDir] : [beforeDir, afterDir];
    html.push(`<div class="card"><h3>Pair ${n + 1}</h3><div class="pair"><img src="${esc(rel(left, img))}" alt="L"><img src="${esc(rel(right, img))}" alt="R"></div></div>`);
  });
  html.push(`</div></body></html>`);
  await writeFile(join(out, "blind.html"), html.join("\n"));
  await writeFile(join(out, "blind-key.json"), JSON.stringify(picks.map((p, n) => ({ pair: n + 1, capture: `${p.world}/${p.vp}/${p.cam}`, after: p.afterOn })), null, 1));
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
