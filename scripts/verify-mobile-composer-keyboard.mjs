#!/usr/bin/env node
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const url = new URL(process.env.TEST_URL ?? "http://127.0.0.1:3283");
const prompts = ["Create a crystal marker", "Color the marker purple"];
const responses = [
  [
    {
      type: "reserve_entity",
      entity: {
        id: "marker",
        label: "Crystal marker",
        position: [0, 0, 0],
        stage: "seed",
      },
    },
    {
      type: "set_geometry",
      id: "marker",
      geometry: { kind: "crystal", detail: "refined" },
    },
    { type: "commit_revision", message: "Placed the marker." },
  ],
  [
    { type: "set_material", id: "marker", color: "#8056d5" },
    { type: "commit_revision", message: "Colored the marker." },
  ],
];

// Desktop Chromium has no native keyboard. Supply only the visual viewport
// changes the keyboard would send, leaving browser layout and hit testing real.
async function setVisualViewport(page, dimensions) {
  await page.evaluate((next) => window.setKeyboardViewport(next), dimensions);
}

async function geometry(page) {
  return page.evaluate(() => {
    const box = (selector) => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return {
        x: rect.x,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
      };
    };
    const send = box(".create-button");
    return {
      innerHeight,
      scale: visualViewport.scale,
      visualTop: visualViewport.offsetTop,
      visualBottom: visualViewport.offsetTop + visualViewport.height,
      panel: box(".composer-shell"),
      prompt: box("#prompt"),
      send,
      sendHittable: Boolean(
        document
          .elementFromPoint(
            send.x + send.width / 2,
            (send.top + send.bottom) / 2,
          )
          ?.closest(".create-button"),
      ),
      canvas: box(".scene canvas"),
    };
  });
}

const browser = await chromium.launch();
const failures = [];
try {
  for (const viewport of [
    { width: 390, height: 640 },
    { width: 568, height: 320 },
  ]) {
    const context = await browser.newContext({
      viewport,
      isMobile: true,
      hasTouch: true,
      reducedMotion: "reduce",
    });
    await context.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, attributes) {
        if (["webgl2", "webgl", "experimental-webgl"].includes(kind))
          return null;
        return original.call(this, kind, attributes);
      };
      window.setKeyboardViewport = (next) => {
        for (const property of ["height", "offsetTop"]) {
          delete visualViewport[property];
          if (next && property in next) {
            Object.defineProperty(visualViewport, property, {
              value: next[property],
              configurable: true,
            });
          }
        }
        visualViewport.dispatchEvent(new Event(next?.event ?? "resize"));
      };
    });
    const requests = [];
    await context.route("**/*", async (route) => {
      const target = new URL(route.request().url());
      if (target.origin !== url.origin) return route.abort();
      if (target.pathname === "/api/config")
        return route.fulfill({ json: { accounts: false, publishing: false } });
      if (target.pathname === "/api/trial")
        return route.fulfill({
          json: { enabled: true, remaining: 3, limit: 3 },
        });
      if (target.pathname === "/api/generate") {
        const body = route.request().postDataJSON();
        const commands = responses[requests.length];
        requests.push(body.prompt);
        assert(
          commands,
          "generation should be called only for the two fixture prompts",
        );
        return route.fulfill({
          contentType: "application/x-ndjson",
          body:
            commands.map((command) => JSON.stringify(command)).join("\n") +
            "\n",
        });
      }
      if (target.pathname.startsWith("/api/")) return route.abort();
      return route.continue();
    });
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await page.goto(url.href);
      await expect(
        page.locator('main[data-renderer-availability="ready"]'),
      ).toBeVisible();
      const prompt = page.locator("#prompt");
      const landscape = viewport.width > viewport.height;
      const keyboard = {
        // Android Chrome with Gboard left 71 CSS pixels in landscape.
        height: landscape ? 71 : 318,
        offsetTop: 0,
      };
      for (const [index, instruction] of prompts.entries()) {
        const phase = index ? "workspace" : "landing";
        const name = `${viewport.width}x${viewport.height} ${phase}`;
        await expect(page.locator(".scene canvas")).toBeVisible();
        await expect(page.locator(".create-button")).toBeVisible();
        const normal = await geometry(page);
        await prompt.fill(instruction);
        if (index) {
          await cdp.send("Emulation.setPageScaleFactor", {
            pageScaleFactor: 2,
          });
          await expect.poll(async () => (await geometry(page)).scale).toBe(2);
          await expect
            .poll(async () => (await geometry(page)).panel)
            .toEqual(normal.panel);
          await cdp.send("Emulation.setPageScaleFactor", {
            pageScaleFactor: 1,
          });
        }
        await setVisualViewport(page, keyboard);
        const checkKeyboard = async () => {
          await expect
            .poll(
              async () => {
                const current = await geometry(page);
                return (
                  current.visualBottom - current.panel.bottom === 6 &&
                  current.panel.top >= current.visualTop &&
                  current.sendHittable &&
                  [current.prompt, current.send].every(
                    (box) =>
                      box.top >= current.panel.top &&
                      box.bottom <= current.panel.bottom &&
                      box.x >= current.panel.x &&
                      box.x + box.width <=
                        current.panel.x + current.panel.width,
                  )
                );
              },
              { timeout: 1500 },
            )
            .toBe(true);
        };
        let fitsAboveKeyboard = false;
        try {
          await checkKeyboard();
          await setVisualViewport(page, {
            ...keyboard,
            offsetTop: landscape ? (index ? 157 : 132) : 38,
            event: "scroll",
          });
          await checkKeyboard();
          const active = await geometry(page);
          assert.equal(active.innerHeight, normal.innerHeight);
          assert.deepEqual(active.canvas, normal.canvas);
          fitsAboveKeyboard = true;
          console.log(`${name} keyboard geometry`, active);
        } catch (error) {
          failures.push(name);
          console.error(
            `${name} keyboard geometry`,
            await geometry(page),
            error.message,
          );
        }
        if (index === 0) {
          // Native Back can dismiss the keyboard while the prompt stays focused.
          await setVisualViewport(page, null);
          await expect
            .poll(async () => (await geometry(page)).panel)
            .toEqual(normal.panel);
          if (fitsAboveKeyboard) {
            await setVisualViewport(page, keyboard);
            await checkKeyboard();
          }
        }
        if (index && !landscape) await prompt.press("Enter");
        else await page.locator(".create-button").tap();
        await setVisualViewport(page, null);
        await expect(
          page.getByText(index ? "Colored the marker." : "Placed the marker.", {
            exact: true,
          }),
        ).toBeVisible();
      }
      assert.deepEqual(requests, prompts);
      await expect(page.locator(".create-button")).toBeVisible();
      const settled = await geometry(page);
      assert(settled.visualBottom >= settled.send.bottom);
      await page.getByRole("button", { name: "Play", exact: true }).tap();
      await expect(page.locator("main.sheet-closed")).toBeVisible();
      await expect(page.locator(".scene")).toBeFocused();
      const playing = await geometry(page);
      await setVisualViewport(page, keyboard);
      await expect
        .poll(async () => (await geometry(page)).panel)
        .toEqual(playing.panel);
      assert.deepEqual((await geometry(page)).canvas, playing.canvas);
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(
    failures,
    [],
    "prompt and submission must fit above the keyboard",
  );
} finally {
  await browser.close();
}
