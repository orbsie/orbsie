import { chromium, expect as playwrightExpect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";

const expect = playwrightExpect.configure({ timeout: 15000 });
const url = new URL(process.env.TEST_URL ?? "http://localhost:3001");
if (
  url.protocol !== "http:" ||
  !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
) {
  throw new Error("The dictation fixture requires a loopback TEST_URL.");
}
const evidence = process.env.DICTATION_EVIDENCE_DIR;
if (evidence) await mkdir(evidence, { recursive: true });

const report = {
  url: url.href,
  engine: "Mocked Web Speech API events in Chromium",
  checks: [],
  pageErrors: [],
  blockedExternalOrigins: [],
  generationRequests: [],
  contrast: {},
};
const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--use-fake-device-for-media-stream",
  ],
});
report.browser = browser.version();

const marker = { id: "dictation-marker", label: "Crystal marker" };
const newColor = "#8056d5";
const generationResponses = [
  [
    {
      type: "reserve_entity",
      entity: { ...marker, position: [0, 0, 0], stage: "seed" },
    },
    {
      type: "set_geometry",
      id: marker.id,
      geometry: { kind: "crystal", detail: "refined" },
    },
    { type: "commit_revision", message: "Placed the crystal marker." },
  ],
  [
    { type: "set_material", id: marker.id, color: newColor },
    { type: "commit_revision", message: "Changed the marker to purple." },
  ],
];

function installSpeechFixture(available) {
  window.__speechFixture = { sessions: [] };
  class SpeechMock {
    constructor() {
      window.__speechFixture.sessions.push(this);
      this.stopped = false;
      this.aborted = false;
    }
    start() {
      // Keep the original handlers to simulate late callbacks already queued
      // before the app could invalidate the session and clear its handlers.
      this.callbacks = {
        result: this.onresult,
        error: this.onerror,
        end: this.onend,
      };
      if (window.__speechFixture.failStart) throw new Error("start failed");
      this.started = true;
    }
    stop() {
      this.stopped = true;
      if (window.__speechFixture.failStop) throw new Error("stop failed");
    }
    abort() {
      this.aborted = true;
      if (window.__speechFixture.failAbort) throw new Error("abort failed");
    }
    emit(...entries) {
      const previous = this.entries ?? [];
      let resultIndex = 0;
      while (
        resultIndex < previous.length &&
        resultIndex < entries.length &&
        previous[resultIndex][0] === entries[resultIndex][0] &&
        previous[resultIndex][1] === entries[resultIndex][1]
      )
        resultIndex += 1;
      this.entries = entries;
      this.callbacks.result({
        resultIndex,
        results: entries.map(([transcript, isFinal]) => ({
          0: { transcript },
          isFinal,
        })),
      });
    }
  }

  for (const name of ["SpeechRecognition", "webkitSpeechRecognition"]) {
    Object.defineProperty(window, name, {
      value:
        available && name === "webkitSpeechRecognition"
          ? SpeechMock
          : undefined,
      configurable: true,
    });
  }
}

async function openComposer({ touch = false, supported = true } = {}) {
  const context = await browser.newContext({
    viewport: touch
      ? { width: 390, height: 844 }
      : { width: 1440, height: 1000 },
    isMobile: touch,
    hasTouch: touch,
    locale: "en-US",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.addInitScript(installSpeechFixture, supported);
  const requests = [];
  const activate = (button) => (touch ? button.tap() : button.click());
  await context.route("**/*", async (route) => {
    const request = route.request();
    const target = new URL(request.url());
    if (target.origin !== url.origin) {
      if (!report.blockedExternalOrigins.includes(target.origin))
        report.blockedExternalOrigins.push(target.origin);
      return route.abort();
    }
    if (target.pathname === "/api/trial") {
      return route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } });
    }
    if (target.pathname === "/api/config") {
      return route.fulfill({ json: { accounts: false, publishing: false } });
    }
    if (target.pathname === "/api/generate" && request.method() === "POST") {
      const { prompt, selected } = request.postDataJSON();
      const commands = generationResponses[requests.length];
      const summary = { prompt, selected: selected ?? null };
      requests.push(summary);
      report.generationRequests.push({
        viewport: touch ? "touch" : "desktop",
        ...summary,
      });
      if (!commands) return route.abort();
      return route.fulfill({
        contentType: "application/x-ndjson",
        body:
          commands.map((command) => JSON.stringify(command)).join("\n") + "\n",
      });
    }
    if (request.method() !== "GET" || target.pathname.startsWith("/api/")) {
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => report.pageErrors.push(error.message));
  const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
  report.permissionPolicy ??= response?.headers()["permissions-policy"];
  expect(response?.ok()).toBe(true);
  const composer = page.getByRole("region", {
    name: "Create a world",
    exact: true,
  });
  const prompt = composer.getByRole("textbox", {
    name: "What experience to build?",
    exact: true,
  });
  const microphone = composer.getByRole("button", {
    name: "Dictate prompt",
    exact: true,
  });
  const stop = composer.getByRole("button", {
    name: "Stop dictation",
    exact: true,
  });
  const toast = (message) =>
    page.getByRole("status").filter({ hasText: message });
  await expect(prompt).toBeVisible();
  await expect(microphone).toHaveAttribute(
    "title",
    supported
      ? "Dictate using your browser’s speech service"
      : "Speech input unavailable in this browser",
  );
  return {
    context,
    page,
    composer,
    prompt,
    microphone,
    stop,
    toast,
    requests,
    activate,
  };
}

async function verifyInterruptedStop({
  page,
  prompt,
  microphone,
  stop,
  toast,
}) {
  await prompt.fill("Keep");
  await microphone.click();
  await page.evaluate(() =>
    window.__speechFixture.sessions.at(-1).emit(["these words", false]),
  );
  await expect(prompt).toHaveValue("Keep these words");
  await stop.click();
  await page.evaluate(() => window.__speechFixture.sessions.at(-1).emit());
  await expect(prompt).toHaveValue("Keep these words");
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const { aborted, onresult, onerror, onend } =
            window.__speechFixture.sessions.at(-1);
          return (
            aborted && onresult === null && onerror === null && onend === null
          );
        }),
      { timeout: 5000 },
    )
    .toBe(true);
  await page.evaluate(() =>
    window.__speechFixture.sessions.at(-1).emit(["after the deadline", true]),
  );
  await expect(prompt).toHaveValue("Keep these words");
  report.checks.push("Stop without end times out and keeps the existing draft");

  await microphone.click();
  await stop.click();
  await microphone.click();
  expect(
    await page.evaluate(() => {
      const [previous, replacement] = window.__speechFixture.sessions.slice(-2);
      previous.emit(["previous session", true]);
      previous.callbacks.error({ error: "not-allowed" });
      previous.callbacks.end();
      replacement.emit(["and add more", true]);
      return previous.aborted && replacement.started && !replacement.aborted;
    }),
  ).toBe(true);
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  await expect(prompt).toHaveValue("Keep these words and add more");
  await expect(toast("Microphone access was denied")).toHaveCount(0);
  await stop.click();
  expect(
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
      Reflect.deleteProperty(document, "hidden");
      const session = window.__speechFixture.sessions.at(-1);
      session.emit(["hidden session", true]);
      return session.aborted;
    }),
  ).toBe(true);
  await expect(prompt).toHaveValue("Keep these words and add more");
  report.checks.push(
    "Immediate restart and hiding invalidate previous callbacks",
  );

  await microphone.click();
  await page.evaluate(() =>
    Object.assign(window.__speechFixture, { failStop: true, failAbort: true }),
  );
  await stop.click();
  expect(
    await page.evaluate(() => {
      Object.assign(window.__speechFixture, {
        failStop: false,
        failAbort: false,
      });
      const session = window.__speechFixture.sessions.at(-1);
      session.emit(["failed session", true]);
      return session.stopped && session.aborted;
    }),
  ).toBe(true);
  await expect(microphone).toHaveAttribute("aria-pressed", "false");
  await expect(prompt).toHaveValue("Keep these words and add more");
  report.checks.push("Browser exceptions during stop and abort keep the draft");
}

async function checkComposerLayout(
  { page, composer, prompt, microphone },
  key,
) {
  await expect(prompt).toHaveAttribute(
    "placeholder",
    "What experience to build?",
  );
  for (const name of ["Island", "Garden"]) {
    await expect(
      composer.getByRole("button", { name, exact: true }),
    ).toHaveCount(0);
  }
  await expect(microphone).toBeInViewport({ ratio: 1 });
  const layout = await composer.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return {
      horizontalOffset: Math.abs((left + right - innerWidth) / 2),
      withinViewport:
        left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight,
      pageOverflows: document.documentElement.scrollWidth > innerWidth,
    };
  });
  expect(layout.horizontalOffset).toBeLessThan(2);
  expect(layout.withinViewport).toBe(true);
  expect(layout.pageOverflows).toBe(false);
  report[key] = layout;
  if (evidence)
    await page.screenshot({ path: join(evidence, `${key}-composer.png`) });
}

function contrast(foreground, background, surface = [0, 0, 0]) {
  const channels = (color) => color.match(/[\d.]+/g).map(Number);
  const luminance = (rgb) =>
    rgb
      .map((channel) => channel / 255)
      .map((channel) =>
        channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4,
      )
      .reduce(
        (sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i],
        0,
      );
  // The translucent composer may sit over any scene color. Test both
  // extreme surfaces for these opaque foregrounds on a light background.
  const [red, green, blue, opacity = 1] = channels(background);
  const composite = [red, green, blue].map(
    (channel, i) => channel * opacity + surface[i] * (1 - opacity),
  );
  const levels = [luminance(channels(foreground)), luminance(composite)];
  return (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05);
}

async function recordContrast(key, foreground, background) {
  const color = await foreground.evaluate(
    (element) => getComputedStyle(element).color,
  );
  const fill = await background.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  report.contrast[key] = {
    color,
    background: fill,
    ratio: Math.min(
      contrast(color, fill),
      contrast(color, fill, [255, 255, 255]),
    ),
  };
}

async function assertSubmissionCancels(page) {
  await expect
    .poll(() =>
      page.evaluate(() => window.__speechFixture.sessions.at(-1).aborted),
    )
    .toBe(true);
  await page.evaluate(() => {
    const session = window.__speechFixture.sessions.at(-1);
    session.emit(["late speech after submit", true]);
    session.callbacks.error({ error: "not-allowed" });
    session.callbacks.end();
  });
  await expect(
    page.getByRole("button", { name: "Stop dictation" }),
  ).toHaveCount(0);
}

async function verifyDictatedSubmission(landing, viewport) {
  const {
    page,
    composer,
    prompt,
    microphone,
    stop,
    activate,
    requests,
    toast,
  } = landing;
  const createText = "Create a crystal marker";
  const changeText = "Make it purple";
  await prompt.fill("Create a");
  await activate(microphone);
  await page.evaluate(() =>
    window.__speechFixture.sessions.at(-1).emit(["crystal marker", false]),
  );
  await expect(prompt).toHaveValue(createText);
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  const create = composer.getByRole("button", { name: "Create", exact: true });
  await expect(create).toBeEnabled();
  if (viewport === "touch") await activate(create);
  else await prompt.press("Enter");
  await assertSubmissionCancels(page);

  const workspace = page.getByRole("region", {
    name: "World conversation",
    exact: true,
  });
  await expect(
    workspace.getByText("Placed the crystal marker.", { exact: true }),
  ).toBeVisible();
  expect(requests).toEqual([{ prompt: createText, selected: null }]);
  await activate(
    workspace.getByRole("button", { name: "Show objects", exact: true }),
  );
  await activate(page.getByRole("button", { name: marker.label }));
  const selectedPrompt = workspace.getByRole("textbox", {
    name: "Change this object",
    exact: true,
  });
  await expect(selectedPrompt).toHaveValue("");
  await selectedPrompt.fill("Make it");
  await activate(
    workspace.getByRole("button", { name: "Dictate prompt", exact: true }),
  );
  await page.evaluate(() =>
    window.__speechFixture.sessions.at(-1).emit(["purple", true]),
  );
  await expect(selectedPrompt).toHaveValue(changeText);
  if (viewport === "touch")
    await activate(
      workspace.getByRole("button", { name: "Stop dictation", exact: true }),
    );
  await activate(
    workspace.getByRole("button", { name: "Change this", exact: true }),
  );
  await assertSubmissionCancels(page);
  await expect(
    workspace.getByText("Changed the marker to purple.", { exact: true }),
  ).toBeVisible();
  await expect(selectedPrompt).toHaveValue("");
  await expect(toast("Microphone access was denied")).toHaveCount(0);
  expect(requests).toEqual([
    { prompt: createText, selected: null },
    { prompt: changeText, selected: marker.id },
  ]);
  await expect
    .poll(async () => {
      const { project } = await storageSnapshot(page);
      return project?.entities.find(({ id }) => id === marker.id)?.color;
    })
    .toBe(newColor);
  report.checks.push(
    `${viewport}: Create and selected-object Change this submit dictated text, ignore stale callbacks, and save the fixture edit`,
  );
}

try {
  const desktop = await openComposer();
  const { page, prompt, microphone, stop, toast } = desktop;
  await checkComposerLayout(desktop, "desktop");
  expect(report.permissionPolicy).toContain("microphone=(self)");
  report.checks.push(
    "Desktop composer and same-origin microphone permission policy",
  );
  await recordContrast("idleIcon", microphone, desktop.composer);

  await prompt.fill("Create  ");
  await prompt.press("Tab");
  await page.keyboard.press("Tab");
  await expect(microphone).toBeFocused();
  await microphone.press("Space");
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  await expect(toast("Listening…")).toBeVisible();
  await recordContrast("listeningIcon", stop, stop);
  await recordContrast("listeningLabel", toast("Listening…"), desktop.composer);
  if (evidence)
    await page.screenshot({ path: join(evidence, "desktop-listening.png") });
  expect(
    await page.evaluate(() => {
      const [session] = window.__speechFixture.sessions;
      return {
        started: session.started,
        lang: session.lang,
        continuous: session.continuous,
        interim: session.interimResults,
      };
    }),
  ).toEqual({ started: true, lang: "en-US", continuous: true, interim: true });
  await page.evaluate(() =>
    window.__speechFixture.sessions[0].emit(["a sunny", false]),
  );
  await expect(prompt).toHaveValue("Create a sunny");
  await page.evaluate(() =>
    window.__speechFixture.sessions[0].emit(
      ["a sunny garden", true],
      ["with a", false],
    ),
  );
  await expect(prompt).toHaveValue("Create a sunny garden with a");
  await stop.click();
  expect(
    await page.evaluate(() => ({
      stopped: window.__speechFixture.sessions[0].stopped,
      listening: document.querySelector(".dictation-status") !== null,
    })),
  ).toEqual({ stopped: true, listening: false });
  expect(
    await page.evaluate(async () => {
      window.__speechFixture.sessions[0].emit(["a sunny garden", true]);
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      return document.getElementById("prompt").value;
    }),
  ).toBe("Create a sunny garden with a");
  await page.evaluate(() => {
    const [session] = window.__speechFixture.sessions;
    session.emit(["a sunny garden", true], ["with a pond", true]);
    session.callbacks.end();
  });
  await expect(prompt).toHaveValue("Create a sunny garden with a pond");
  await expect(microphone).toHaveAttribute("aria-pressed", "false");
  report.checks.push(
    "Preserve typed prefix and displayed words until a new final segment arrives after Stop",
  );

  await microphone.click();
  await page.evaluate(() =>
    window.__speechFixture.sessions[1].emit(["and a bench", false]),
  );
  await expect(prompt).toHaveValue(
    "Create a sunny garden with a pond and a bench",
  );
  await stop.click();
  await prompt.fill("Edited by hand");
  await expect(microphone).toHaveAttribute("aria-pressed", "false");
  expect(
    await page.evaluate(() => window.__speechFixture.sessions[1].aborted),
  ).toBe(true);
  await microphone.click();
  await page.evaluate(() => {
    const session = window.__speechFixture.sessions[1];
    session.emit(["late transcript", true]);
    session.callbacks.error({ error: "not-allowed" });
    session.callbacks.end();
  });
  await expect(prompt).toHaveValue("Edited by hand");
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  await expect(toast("Microphone access was denied")).toHaveCount(0);
  report.checks.push(
    "Manual editing aborts; stale callbacks leave the draft and next session intact",
  );

  const errors = [
    ["not-allowed", "Microphone access was denied"],
    ["audio-capture", "No microphone was found"],
    ["no-speech", "No speech was heard"],
    ["network", "speech service couldn’t connect"],
    ["service-not-allowed", "speech service is unavailable"],
  ];
  for (const [error, message] of errors) {
    await page.evaluate(
      (code) =>
        window.__speechFixture.sessions.at(-1).callbacks.error({ error: code }),
      error,
    );
    await expect(toast(message)).toBeVisible();
    await expect(prompt).toHaveValue("Edited by hand");
    await expect(microphone).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Dismiss message" }).click();
    await microphone.click();
  }
  await page.evaluate(() =>
    window.__speechFixture.sessions
      .at(-1)
      .callbacks.error({ error: "aborted" }),
  );
  await expect(microphone).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.getByRole("button", { name: "Dismiss message" }),
  ).toHaveCount(0);
  await page.evaluate(() => {
    window.__speechFixture.failStart = true;
  });
  await microphone.click();
  await expect(toast("Couldn’t start the microphone")).toBeVisible();
  await expect(microphone).toHaveAttribute("aria-pressed", "false");
  await expect(prompt).toHaveValue("Edited by hand");
  await page.getByRole("button", { name: "Dismiss message" }).click();
  await page.evaluate(() => {
    window.__speechFixture.failStart = false;
  });
  report.checks.push(
    "Permission denial, unavailable service, missing audio, silence, network, abort and startup failure",
  );

  await verifyInterruptedStop(desktop);
  await verifyDictatedSubmission(desktop, "desktop");
  await desktop.context.close();

  const touch = await openComposer({ touch: true });
  await checkComposerLayout(touch, "touch");
  expect(
    await touch.page.evaluate(() => navigator.maxTouchPoints),
  ).toBeGreaterThan(0);
  await touch.microphone.tap();
  await expect(touch.stop).toHaveAttribute("aria-pressed", "true");
  await touch.page.evaluate(() =>
    window.__speechFixture.sessions[0].emit(["A quiet river", true]),
  );
  await expect(touch.prompt).toHaveValue("A quiet river");
  await touch.stop.tap();
  await touch.page.evaluate(() =>
    window.__speechFixture.sessions[0].callbacks.end(),
  );
  await expect(touch.microphone).toHaveAttribute("aria-pressed", "false");
  report.checks.push(
    "Emulated touch viewport can start, populate and stop dictation",
  );
  await verifyDictatedSubmission(touch, "touch");
  await touch.context.close();

  const fallback = await openComposer({ supported: false });
  await fallback.prompt.fill("Typed prompt");
  await fallback.microphone.click();
  await expect(fallback.toast("isn’t available in this browser")).toBeVisible();
  await expect(fallback.prompt).toHaveValue("Typed prompt");
  await expect(fallback.microphone).toHaveAttribute("aria-pressed", "false");
  report.checks.push(
    "Unsupported browser explains fallback and preserves the typed prompt",
  );
  expect(report.pageErrors).toEqual([]);
  expect(
    report.contrast.idleIcon.ratio,
    "Microphone icon contrast",
  ).toBeGreaterThanOrEqual(3);
  expect(
    report.contrast.listeningIcon.ratio,
    "Stop icon contrast",
  ).toBeGreaterThanOrEqual(3);
  expect(
    report.contrast.listeningLabel.ratio,
    "Listening label contrast",
  ).toBeGreaterThanOrEqual(4.5);
  report.checks.push(
    "Landing microphone and listening status meet minimum contrast",
  );
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.failure = error.message;
  process.exitCode = 1;
} finally {
  await browser.close();
  const json = JSON.stringify(report, null, 2);
  if (evidence)
    await writeFile(join(evidence, "dictation-report.json"), json + "\n");
  console.log(json);
}
