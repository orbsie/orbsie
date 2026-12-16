// Browser acceptance for an exported game served over plain http from a LAN
// address, which is not a secure context (no crypto.randomUUID), as with
// `python3 -m http.server`, `vite --host` or `npx serve` opened on a phone.
//
// 1. Export the flagship island from the editor (fixture generation, zero
//    provider calls) and unzip it.
// 2. Serve it with `python3 -m http.server` on 127.0.0.1 and open it as
//    http://lan.test:PORT (--host-resolver-rules maps lan.test to loopback):
//    it reaches main[data-ready=true], opens on its start card, and plays
//    once Play is pressed (holding W scores).
// 3. A forced start-up failure (runtime.js throws, or is missing) shows the
//    readable message instead of a blank page.
// 4. localhost keeps the native randomUUID and plays; file:// keeps its own
//    serving instructions and never shows the start-up message.
// 5. Control: the same export without the boot script stays blank on LAN.
//
//   TEST_URL=http://127.0.0.1:3871 node scripts/verify-standalone-insecure.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { unzipSync } from "fflate";
import { installFixtureGeneration } from "./fixture-generation.mjs";
import { startStandalonePlay } from "./lib/play-start-card.mjs";

const appUrl = process.env.TEST_URL ?? "http://127.0.0.1:3871";
const appOrigin = new URL(appUrl).origin;
const port = Number(process.env.ORBSIE_INSECURE_PORT ?? 3873);
const out =
  process.env.ORBSIE_INSECURE_OUT ?? "docs/evidence/standalone-insecure";
const MESSAGE =
  "This game could not start here. Open it from https:// or localhost, or publish it.";
const FLAGSHIP =
  "Make a sunny little island game where I collect five glowing crystals, bounce across three moving platforms, and reach a portal. Add friendly trees and a pond.";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "lan.test"]);

const report = {
  passed: false,
  appUrl,
  fixture: "modern",
  liveProviderCalls: 0,
  server: `python3 -m http.server ${port} --bind 127.0.0.1`,
  runs: {},
};

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--host-resolver-rules=MAP lan.test 127.0.0.1",
  ],
});
let server;
let root;

/** Export the flagship island through the editor's Share dialog. */
async function exportFlagship() {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  try {
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === "data:" || url.protocol === "blob:")
        return route.fallback();
      if (url.origin !== appOrigin) return route.abort();
      if (
        /^\/api\/(generate\/review|generate\/campaign|chatgpt\/|publish|provider-session)/.test(
          url.pathname,
        )
      )
        return route.abort();
      return route.fallback();
    });
    await installFixtureGeneration(context, { fixture: "modern" });
    const page = await context.newPage();
    await page.goto(appUrl);
    await page
      .locator("main.app[data-renderer-availability]")
      .waitFor({ timeout: 90_000 });
    await page.locator("#prompt").fill(FLAGSHIP);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await page
      .getByText("Your island is alive!", { exact: false })
      .first()
      .waitFor({ timeout: 90_000 });
    await page.getByRole("button", { name: "Share Orb", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Download your world/ }).click();
    const path = join(root, "export.zip");
    await (await download).saveAs(path);
    return unzipSync(await readFile(path));
  } finally {
    await context.close();
  }
}

async function writeSite(name, files, change = {}) {
  const directory = join(root, name);
  for (const [path, bytes] of Object.entries({ ...files, ...change })) {
    const target = join(directory, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  return directory;
}

async function open(name, url, { gameplay = true } = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
  });
  const run = { url, external: [], pageErrors: [] };
  report.runs[name] = run;
  await context.route("**/*", (route) => {
    const target = new URL(route.request().url());
    if (["data:", "blob:", "file:"].includes(target.protocol))
      return route.fallback();
    if (!LOOPBACK.has(target.hostname)) {
      run.external.push(target.href);
      return route.abort();
    }
    return route.fallback();
  });
  if (gameplay)
    await context.addInitScript(() => {
      window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => run.pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  return { context, page, run };
}

const environment = (page) =>
  page.evaluate(() => ({
    secureContext: window.isSecureContext,
    randomUUID: typeof crypto.randomUUID,
    nativeRandomUUID:
      typeof crypto.randomUUID === "function" &&
      /\[native code\]/.test(
        Function.prototype.toString.call(crypto.randomUUID),
      ),
    ready: document.querySelector("main")?.getAttribute("data-ready") ?? null,
    startError:
      document.getElementById("orbsie-start-error")?.textContent ?? null,
    fileHelpVisible: (() => {
      const help = document.getElementById("orbsie-file-help");
      return Boolean(help && !help.hidden);
    })(),
  }));

/**
 * Ready, Play on the start card (with `input`), then holding W on the island
 * route collects the first crystal.
 */
async function plays(name, url, input) {
  const { context, page, run } = await open(name, url);
  try {
    await page.locator("main[data-ready=true]").waitFor({ timeout: 60_000 });
    Object.assign(run, await environment(page));
    run.start = await startStandalonePlay(page, { input });
    await page.waitForFunction(
      () => window.__ORBSIE_GAMEPLAY_READ__?.()?.status === "playing",
      undefined,
      { timeout: 30_000 },
    );
    await page.locator(".gameplay-region").focus();
    await page.keyboard.down("w");
    await page.waitForFunction(
      () => (window.__ORBSIE_GAMEPLAY_READ__?.()?.gameScore ?? 0) >= 1,
      undefined,
      { timeout: 30_000 },
    );
    await page.keyboard.up("w");
    run.gameScore = (
      await page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__())
    ).gameScore;
    await page.screenshot({ path: `${out}/${name}.png` });
    return run;
  } finally {
    await context.close();
  }
}

/** The page never mounts the game; report what the visitor sees. */
async function blank(name, url, waitForMessage) {
  const { context, page, run } = await open(name, url, { gameplay: false });
  try {
    if (waitForMessage)
      await page
        .locator("#orbsie-start-error")
        .waitFor({ timeout: 30_000 })
        .catch(() => undefined);
    else await page.waitForTimeout(6000);
    Object.assign(run, await environment(page));
    run.visibleText = (await page.locator("body").innerText()).slice(0, 300);
    run.alert = await page
      .getByRole("alert")
      .textContent()
      .catch(() => null);
    await page.screenshot({ path: `${out}/${name}.png` });
    return run;
  } finally {
    await context.close();
  }
}

try {
  await mkdir(out, { recursive: true });
  root = await mkdtemp(join(tmpdir(), "orbsie-insecure-"));
  const files = await exportFlagship();
  const html = new TextDecoder().decode(files["index.html"]);
  const [, bootScript] =
    /<script>(\(function\(\)\{var c=window\.crypto[\s\S]*?)<\/script>/.exec(
      html,
    ) ?? [];
  assert.ok(bootScript, "The exported index.html has no boot script.");
  report.exportedFiles = Object.keys(files).length;

  const sites = {
    export: await writeSite("export", files),
    throws: await writeSite("throws", files, {
      "runtime.js": 'throw new Error("Forced start-up failure");\n',
    }),
    missing: await writeSite("missing", files),
    control: await writeSite("control", files, {
      "index.html": html.replace(`<script>${bootScript}</script>`, ""),
    }),
  };
  await rm(join(sites.missing, "runtime.js"));

  server = spawn(
    "python3",
    [
      "-m",
      "http.server",
      String(port),
      "--bind",
      "127.0.0.1",
      "--directory",
      root,
    ],
    { stdio: "ignore" },
  );
  for (let attempt = 0; ; attempt++) {
    const ok = await fetch(`http://127.0.0.1:${port}/export/index.html`)
      .then((response) => response.ok)
      .catch(() => false);
    if (ok) break;
    assert.ok(attempt < 50, "python3 -m http.server did not start.");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const lan = await plays(
    "lan-http",
    `http://lan.test:${port}/export/`,
    "enter",
  );
  assert.equal(lan.secureContext, false, "lan.test should be insecure.");
  assert.equal(lan.randomUUID, "function");
  assert.equal(lan.startError, null);
  assert.ok(lan.gameScore >= 1);

  const local = await plays(
    "localhost-http",
    `http://localhost:${port}/export/`,
    "click",
  );
  assert.equal(local.secureContext, true);
  assert.equal(local.nativeRandomUUID, true, "localhost lost native UUIDs.");
  assert.equal(local.startError, null);

  const thrown = await blank(
    "lan-forced-error",
    `http://lan.test:${port}/throws/`,
    true,
  );
  assert.equal(thrown.startError, MESSAGE);
  assert.equal(thrown.alert, MESSAGE);
  const missing = await blank(
    "lan-missing-bundle",
    `http://lan.test:${port}/missing/`,
    true,
  );
  assert.equal(missing.startError, MESSAGE);

  const file = await blank(
    "file-protocol",
    pathToFileURL(join(sites.export, "index.html")).href,
    false,
  );
  assert.equal(file.fileHelpVisible, true, "file:// lost its instructions.");
  assert.equal(file.startError, null, "file:// showed the start-up message.");

  // Without the boot script the same LAN page stays blank: the defect.
  const control = await blank(
    "lan-without-boot-script",
    `http://lan.test:${port}/control/`,
    false,
  );
  report.controlWithoutBootScript = {
    ready: control.ready,
    randomUUID: control.randomUUID,
    pageErrors: control.pageErrors,
  };

  for (const run of Object.values(report.runs))
    assert.deepEqual(run.external, []);
  assert.deepEqual(lan.pageErrors, []);
  assert.deepEqual(local.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  server?.kill();
  await browser.close();
  if (root) await rm(root, { recursive: true, force: true });
  await writeFile(`${out}/report.json`, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
}
