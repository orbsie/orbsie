#!/usr/bin/env node
// Canvas2D software renderer frame time probe (inference-free).
// Forces SoftwareWorld by making getContext("webgl*") return null, seeds a
// pinned detail-bench corpus world into the draft store, continues it and
// samples SoftwareWorld's own per-frame duration (fixture diagnostics:
// lastFrameDurationMs, the time animate() spends drawing a frame) while the
// editor idles and during scripted play (W, A, D, S).
//
//   node docs/evidence/detail-bench-20261215/int8-8fb8ce22/software/software-frame-probe.mjs --origin http://127.0.0.1:PORT --label base \
//     --worlds a,b --profiles desktop,phone-cpu4 --seconds 6 --out FILE.json
import { writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// Run from any checkout that has the detail bench: the repo root is five levels up.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const BENCH = join(ROOT, "scripts/detail-bench");
const { chromium } = createRequire(join(ROOT, "package.json"))("@playwright/test");
const { resolveCorpus } = await import(join(BENCH, "corpus.mjs"));
const { createRouteLog, installGuard, guardSummary } = await import(join(BENCH, "guard.mjs"));

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]?.startsWith("--") ? true : all[i + 1]]] : acc), []),
);
const origin = args.origin;
if (typeof origin !== "string") {
  console.error("usage: node software-frame-probe.mjs --origin http://127.0.0.1:PORT --label NAME [--worlds a,b] [--profiles desktop,phone-cpu4] [--seconds 6] [--out FILE] [--shots DIR]");
  process.exit(1);
}
const seconds = Number(args.seconds ?? 6);
const out = args.out;
const shots = args.shots;
const PROFILES = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, cpu: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, cpu: 1,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" },
};
PROFILES["phone-cpu4"] = { ...PROFILES.phone, cpu: 4 };
const profiles = String(args.profiles ?? "desktop,phone-cpu4").split(",");
const worldsAll = await resolveCorpus("A");
const only = args.worlds ? String(args.worlds).split(",") : null;
const worlds = only ? only.map((n) => worldsAll.find((w) => w.name === n)).filter(Boolean) : worldsAll;

const q = (s, p) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))] : null);
const r2 = (v) => (v === null || !Number.isFinite(v) ? null : +v.toFixed(2));
function stats(values) {
  const s = [...values].sort((a, b) => a - b);
  return { n: s.length, p50: r2(q(s, 0.5)), p95: r2(q(s, 0.95)), p99: r2(q(s, 0.99)), max: r2(s.at(-1) ?? null), mean: r2(s.reduce((a, b) => a + b, 0) / (s.length || 1)) };
}

function initScript() {
  window.__ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_REQUESTED__ = true;
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, attributes) {
    if (kind === "webgl2" || kind === "webgl" || kind === "experimental-webgl") return null;
    return getContext.call(this, kind, attributes);
  };
  const sampler = { on: false, dur: [], gaps: [], lastCount: -1, lastAt: null };
  window.__swProbe = sampler;
  const tick = (now) => {
    const read = window.__ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_READ__;
    if (sampler.on && read) {
      const d = read();
      if (d.frameCount !== sampler.lastCount && d.lastFrameDurationMs !== null) {
        sampler.dur.push(d.lastFrameDurationMs);
        if (sampler.lastAt !== null && d.lastFrameAtMs !== null) sampler.gaps.push(d.lastFrameAtMs - sampler.lastAt);
        sampler.lastCount = d.frameCount;
        sampler.lastAt = d.lastFrameAtMs;
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

async function seedDraft(page, world) {
  const models = [...world.glbs.values()].map(({ metadata, glb }) => ({ metadata, b64: Buffer.from(glb).toString("base64") }));
  await page.evaluate(
    async ({ models, project }) => {
      const open = indexedDB.open("keyval-store");
      const db = await new Promise((resolve, reject) => {
        open.onupgradeneeded = () => open.result.createObjectStore("keyval");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const put = (value, key) =>
        new Promise((resolve, reject) => {
          const request = db.transaction("keyval", "readwrite").objectStore("keyval").put(value, key);
          request.onsuccess = resolve;
          request.onerror = () => reject(request.error);
        });
      for (const m of models) {
        const bin = atob(m.b64);
        const glb = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) glb[i] = bin.charCodeAt(i);
        await put({ metadata: m.metadata, glb }, `orbsie-model:${m.metadata.sha256}`);
      }
      await put({ project, history: [], future: [], savedAt: Date.now() }, "orbsie-draft");
      db.close();
    },
    { models, project: world.project },
  );
}

async function phase(page, ms) {
  await page.evaluate(() => Object.assign(window.__swProbe, { on: true, dur: [], gaps: [], lastCount: -1, lastAt: null }));
  await page.waitForTimeout(ms);
  return page.evaluate(() => {
    const s = window.__swProbe;
    s.on = false;
    return { dur: s.dur, gaps: s.gaps };
  });
}

const browser = await chromium.launch({ headless: true });
const routeLog = createRouteLog();
const results = [];
try {
  for (const world of worlds)
    for (const profileName of profiles) {
      const profile = PROFILES[profileName];
      const touch = Boolean(profile.hasTouch);
      const { cpu, ...contextOptions } = profile;
      const context = await browser.newContext({ serviceWorkers: "block", reducedMotion: "no-preference", ...contextOptions });
      await installGuard(context, routeLog);
      await context.addInitScript(initScript);
      const page = await context.newPage();
      page.setDefaultTimeout(60000 * cpu);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
      const row = { world: world.name, profile: profileName, label: args.label };
      try {
        await page.goto(origin, { waitUntil: "domcontentloaded" });
        await page.locator("main.app[data-renderer-availability=ready]").waitFor({ timeout: 120000 });
        await seedDraft(page, world);
        const cdp = await context.newCDPSession(page);
        if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.locator("main.app[data-renderer-availability=ready]").waitFor({ timeout: 120000 });
        const resume = page.getByRole("button", { name: "Continue your saved world" });
        await resume.waitFor({ timeout: 60000 });
        if (touch) await resume.tap();
        else await resume.click();
        await page.locator(".software-world canvas").waitFor({ timeout: 60000 });
        row.renderer = await page.evaluate(() => (window.__ORBSIE_SOFTWARE_WORLD_DIAGNOSTICS_READ__ ? "software" : "unknown"));
        // Settle: geometry decodes and residency formation (same wait on both builds).
        await page.waitForTimeout(cpu > 1 ? 15000 : 6000);
        for (const name of ["Dismiss message", "Dismiss hint", "Close"]) {
          const b = page.getByRole("button", { name, exact: true }).first();
          if (await b.isVisible().catch(() => false)) await b.click({ timeout: 2000 }).catch(() => {});
        }
        const idle = await phase(page, seconds * 1000);
        row.idle = { duration: stats(idle.dur), gap: stats(idle.gaps) };
        if (shots) {
          await mkdir(shots, { recursive: true });
          await page.screenshot({ path: join(shots, `${args.label}-${world.name}-${profileName}-editor.png`) });
        }
        const play = page.locator(".play-toolbar button", { hasText: /^Play/ }).first();
        if (await play.isVisible().catch(() => false)) {
          if (touch) await play.tap();
          else await play.click();
          await page.waitForTimeout(1500 * cpu);
          await page.evaluate(() => Object.assign(window.__swProbe, { on: true, dur: [], gaps: [], lastCount: -1, lastAt: null }));
          const plan = [["w", 0.3], ["a", 0.2], ["d", 0.2], ["s", 0.3]];
          for (const [key, share] of plan) {
            const ms = seconds * 1000 * share;
            if (!touch) {
              await page.keyboard.down(key);
              await page.waitForTimeout(ms);
              await page.keyboard.up(key);
              continue;
            }
            const b = await page.locator(`.touch-controls button[aria-label="Move ${key}"]`).first().boundingBox().catch(() => null);
            if (!b) {
              await page.waitForTimeout(ms);
              continue;
            }
            await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2, id: 1 }] });
            await page.waitForTimeout(ms);
            await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          }
          const p = await page.evaluate(() => {
            const s = window.__swProbe;
            s.on = false;
            return { dur: s.dur, gaps: s.gaps };
          });
          row.play = { duration: stats(p.dur), gap: stats(p.gaps) };
          if (shots) await page.screenshot({ path: join(shots, `${args.label}-${world.name}-${profileName}-play.png`) });
        } else row.play = null;
      } catch (error) {
        row.error = String(error?.message ?? error).split("\n")[0].slice(0, 300);
      } finally {
        row.pageErrors = errors;
        await context.close();
      }
      results.push(row);
      console.log(JSON.stringify({ w: row.world, p: row.profile, idle: row.idle?.duration, play: row.play?.duration, err: row.error }));
    }
} finally {
  await browser.close();
}
const report = { origin, label: args.label, seconds, guard: guardSummary(routeLog), results };
if (out) {
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(report, null, 1));
}
console.log(`guard: ${report.guard.requests} requests, ${report.guard.violations} violations`);
if (report.guard.violations) process.exitCode = 2;
