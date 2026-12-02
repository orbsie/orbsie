#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect, firefox } from "@playwright/test";
import { build } from "esbuild";

const longGroupName = "Windbreak".repeat(11);
const { outputFiles } = await build({
  stdin: {
    contents: `
      import { createRoot } from "react-dom/client";
      import Orbsie from "./src/components/orbsie";
      import { blankProject } from "./src/lib/protocol";
      import { useOrb } from "./src/lib/store";

      const object = (id, label, stage = "ready", index = 0) => ({
        id, label, stage, position: [index % 8, 0, Math.floor(index / 8)],
        scale: [0.4, 0.4, 0.4], color: "#83a66d",
        geometry: { kind: "rock", detail: "coarse" },
      });
      const group = (id, label, parentId) => ({
        id, label, parentId, position: [1, 0, 1], scale: [1, 1, 1],
      });
      const original = {
        ...blankProject(),
        id: "object-finder-garden",
        title: "Object finder garden",
        revision: 1,
        groups: [
          group("garden", "Garden"),
          group("terrace-n01", "North Terrace", "garden"),
          group("courtyard", "Courtyard"),
          group("terrace-s02", "South Terrace", "courtyard"),
          group("long-parent", ${JSON.stringify(longGroupName)}, "terrace-s02"),
        ],
        entities: [
          { ...object("ridge-gate-01", "Stone Gate"), parentId: "terrace-n01" },
          ...Array.from({ length: 36 }, (_, i) => ({
            ...object("stone-" + (i + 1), "Marker " + (i + 1), "ready", i),
            parentId: i === 0 ? "long-parent" : undefined,
          })),
          { ...object("ridge-gate-02", "Stone Gate", "ready", 36), parentId: "terrace-s02" },
          object("beacon-003", "Hill Beacon", "seed", 37),
        ],
        messages: [{ role: "assistant", text: "The garden is ready." }],
      };
      const other = {
        ...blankProject(),
        id: "object-finder-orchard",
        title: "Object finder orchard",
        entities: [object("ridge-gate-02", "Orchard Entrance")],
      };
      const open = (project) =>
        useOrb.setState({ project, phase: "editing", selected: undefined });
      open(original);
      window.finderFixture = {
        selection: () => {
          const { project, selected } = useOrb.getState();
          const entity = project.entities.find(({ id }) => id === selected);
          return entity ? [entity.id, entity.parentId ?? null] : null;
        },
        setObjectOrder(ids) {
          const { project } = useOrb.getState();
          const entities = ids
            ? ids.map((id) => original.entities.find((entity) => entity.id === id))
            : original.entities;
          useOrb.setState({ project: { ...project, entities } });
        },
        switchWhileActivating(row) {
          open(other);
          row.click();
        },
        reopenOriginal: () => open(original),
      };
      createRoot(document.getElementById("root")).render(<Orbsie />);
    `,
    resolveDir: process.cwd(),
    sourcefile: "object-finder-fixture.tsx",
    loader: "tsx",
  },
  bundle: true,
  platform: "browser",
  format: "esm",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  outdir: "fixture",
  write: false,
});

const origin = "https://orbsie-fixture.test";
const files = {
  "/": {
    contentType: "text/html",
    body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/editor.css"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>',
  },
  "/editor.css": {
    contentType: "text/css",
    body: await readFile("src/app/globals.css"),
  },
  "/fixture.js": {
    contentType: "text/javascript",
    body: Buffer.from(
      outputFiles.find(({ path }) => path.endsWith(".js")).contents,
    ),
  },
  "/fixture.css": {
    contentType: "text/css",
    body: Buffer.from(
      outputFiles.find(({ path }) => path.endsWith(".css")).contents,
    ),
  },
  "/api/config": { json: { accounts: false } },
  "/api/trial": { json: { enabled: false } },
};
const useFirefox = process.argv.includes("--firefox");
const evidence = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const browser = await (useFirefox ? firefox : chromium).launch({
  executablePath: process.env.ORBSIE_TEST_BROWSER_EXECUTABLE,
  args: useFirefox
    ? []
    : [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
});

try {
  for (const [width, height, mobile] of [
    [1280, 800, false],
    [320, 568, true],
    [667, 320, true],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      isMobile: mobile && !useFirefox,
      hasTouch: mobile,
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    const forbiddenRequests = [];
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (
        url.origin !== origin ||
        request.method() !== "GET" ||
        (url.pathname.startsWith("/api/") && !files[url.pathname])
      ) {
        forbiddenRequests.push(url.pathname);
        return route.abort();
      }
      return route.fulfill(files[url.pathname] || { status: 404 });
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => {
      if (
        error.message !== "THREE.WebGLRenderer: Error creating WebGL context."
      )
        pageErrors.push(error.message);
    });
    await page.goto(origin);
    const toggle = page.getByRole("button", {
      name: "Show objects",
      exact: true,
    });
    const input = page.getByRole("searchbox", { name: "Search objects" });
    const clear = page.getByRole("button", { name: "Clear object search" });
    const rows = page.locator(".object-list button");
    const firstGate = page.getByRole("button", {
      name: "Stone Gate, in Garden, North Terrace, ready",
      exact: true,
    });
    const secondGate = page.getByRole("button", {
      name: "Stone Gate, in Courtyard, South Terrace, ready",
      exact: true,
    });
    const status = page.locator(".object-finder").getByRole("status");
    const selection = () =>
      page.evaluate(() => window.finderFixture.selection());

    await (mobile ? toggle.tap() : toggle.click());
    await expect(rows).toHaveCount(39);
    console.log(`${width}×${height}: found all 39 object rows`);
    await expect(input).toBeVisible({ timeout: 3000 });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Tab");
    await expect(input).toBeFocused();
    assert.ok(
      await input.evaluate(
        (element) => getComputedStyle(element).outlineWidth === "3px",
      ),
    );
    await input.fill("gArDeN NoR StO GaTe");
    await expect(status).toHaveText("1 of 39 objects");
    await expect(firstGate).toBeVisible();
    await expect(secondGate).toHaveCount(0);
    await input.fill("Garden › North Terrace › Stone Gate");
    await expect(rows).toHaveCount(1);
    await expect(firstGate).toBeVisible();
    await input.fill("terrace gate");
    await expect(rows).toHaveCount(2);
    await input.press("Home");
    await input.press("ArrowRight");
    assert.deepEqual(
      await input.evaluate((element) => [
        element.selectionStart,
        element.selectionEnd,
      ]),
      [1, 1],
    );
    await input.press("End");
    await input.pressSequentially(" nor");
    await expect(rows).toHaveCount(1);
    await expect(firstGate).toBeVisible();
    await expect(input).toBeFocused();
    await input.fill("  sToNe gAtE  ");
    await expect(rows).toHaveCount(2);
    await expect(status).toHaveText("2 of 39 objects");
    await expect(firstGate).toBeVisible();
    await expect(secondGate).toBeVisible();
    await expect(firstGate.locator(".object-finder-group-path")).toHaveText(
      "Garden › North Terrace",
    );
    await expect(secondGate.locator(".object-finder-group-path")).toHaveText(
      "Courtyard › South Terrace",
    );
    await input.press("Enter");
    assert.equal(await selection(), null);
    for (const init of [
      { key: "ArrowDown", isComposing: true },
      { key: "Escape", isComposing: true },
      { key: "Escape", keyCode: 229 },
    ]) {
      assert.ok(
        await input.evaluate(
          (element, init) =>
            element.dispatchEvent(
              new KeyboardEvent("keydown", {
                ...init,
                bubbles: true,
                cancelable: true,
              }),
            ),
          init,
        ),
        `The finder leaves IME ${JSON.stringify(init)} available`,
      );
    }
    await page.keyboard.press("Shift+ArrowDown");
    await expect(input).toHaveValue("  sToNe gAtE  ");
    await expect(input).toBeFocused();

    if (evidence)
      await page.screenshot({ path: join(evidence, `${width}x${height}.png`) });
    if (mobile) {
      for (const target of [toggle, input, clear, firstGate]) {
        const box = await target.boundingBox();
        const obstructions = await target.evaluate((element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect();
          const points = [left + 4, right - 4].flatMap((x) =>
            [top + 4, bottom - 4].map((y) => document.elementFromPoint(x, y)),
          );
          return points
            .filter((point) => !element.contains(point))
            .map((point) => point?.outerHTML.slice(0, 150));
        });
        assert.ok(
          box &&
            box.width >= 44 &&
            box.height >= 44 &&
            box.x >= 0 &&
            box.y >= 0 &&
            box.x + box.width <= width &&
            box.y + box.height <= height &&
            obstructions.length === 0,
          `Target is at least 44×44 and fits within the viewport: ${JSON.stringify({ box, obstructions })}`,
        );
      }
      await input.tap();
      await expect(input).toBeFocused();
    }

    await page.keyboard.press("ArrowDown");
    await expect(firstGate).toBeFocused();
    assert.equal(
      await firstGate.evaluate((row) => getComputedStyle(row).outlineWidth),
      "3px",
    );
    await page.keyboard.press("ArrowUp");
    await expect(firstGate).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(secondGate).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(secondGate).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(firstGate).toBeFocused();
    assert.equal(await selection(), null);
    await page.keyboard.press("Shift+Tab");
    await expect(clear).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(input).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(clear).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(firstGate).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(toggle).toBeFocused();
    await expect(rows).toHaveCount(0);
    assert.deepEqual(await selection(), ["ridge-gate-01", "terrace-n01"]);
    await expect(
      page.getByRole("button", { name: "Clear selected object" }),
    ).toBeVisible();

    await toggle.press("Enter");
    await expect(input).toHaveValue("");
    await expect(firstGate).toHaveAttribute("aria-current", "true");
    await input.fill("  GATE-02 ");
    await expect(rows).toHaveCount(1);
    await expect(secondGate).toBeVisible();
    await input.fill("TERRACE-S02 courtyard Stone Gate-02");
    await expect(rows).toHaveCount(1);
    await expect(secondGate).toBeVisible();
    await expect(secondGate).not.toHaveAttribute("aria-current", "true");
    assert.deepEqual(await selection(), ["ridge-gate-01", "terrace-n01"]);
    await input.fill("missing");
    await expect(rows).toHaveCount(0);
    await expect(status).toHaveText("No matching objects");
    await page.keyboard.press("ArrowDown");
    await expect(input).toBeFocused();
    assert.deepEqual(await selection(), ["ridge-gate-01", "terrace-n01"]);
    await (mobile ? clear.tap() : clear.click());
    await expect(input).toBeFocused();
    await expect(rows).toHaveCount(39);
    await expect(firstGate).toHaveAttribute("aria-current", "true");
    await input.fill("marker 1 long-parent");
    await expect(rows).toHaveCount(1);
    const longPath = rows.first().locator(".object-finder-group-path");
    await expect(longPath).toHaveText(
      `Courtyard › South Terrace › ${longGroupName}`,
    );
    assert.ok(
      await longPath.evaluate((element) => {
        const list = element.closest(".object-list");
        return (
          element.scrollWidth <= element.clientWidth &&
          list.scrollWidth <= list.clientWidth
        );
      }),
      "A long group name fits within the result list",
    );
    await input.press("Escape");
    await expect(rows).toHaveCount(39);
    await rows.nth(36).focus();
    await page.keyboard.press("ArrowDown");
    await expect(secondGate).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(rows.last()).toBeFocused();
    await expect(rows.last()).toBeInViewport({ ratio: 0.98 });
    await expect(rows.last()).toHaveAccessibleName("Hill Beacon seed");
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await toggle.press("Enter");
    await input.fill("beacon-003");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAccessibleName("Hill Beacon seed");
    await page.keyboard.press("ArrowDown");
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(input).toHaveValue("");
    await expect(input).toBeFocused();
    await input.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(rows).toHaveCount(0);

    await toggle.press("Enter");
    await input.fill("stone gate");
    await page.keyboard.press("ArrowDown");
    await expect(firstGate).toBeFocused();
    await page.evaluate(() =>
      window.finderFixture.setObjectOrder(["ridge-gate-02", "ridge-gate-01"]),
    );
    await expect(rows.first()).toHaveAccessibleName(
      "Stone Gate, in Courtyard, South Terrace, ready",
    );
    await expect(firstGate).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(secondGate).toBeFocused();
    await page.evaluate(() =>
      window.finderFixture.setObjectOrder(["ridge-gate-01"]),
    );
    await expect(rows).toHaveCount(1);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("stone gate");
    await expect(firstGate).toHaveAttribute("aria-current", "true");
    await page.evaluate(() => window.finderFixture.setObjectOrder());
    await expect(rows).toHaveCount(2);
    await expect(input).toBeFocused();
    await input.fill("ridge-gate-02");
    await expect(rows).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await expect(secondGate).toBeFocused();
    assert.deepEqual(await selection(), ["ridge-gate-01", "terrace-n01"]);
    await page.keyboard.press("Enter");
    await expect(toggle).toBeFocused();
    await expect(rows).toHaveCount(0);
    assert.deepEqual(await selection(), ["ridge-gate-02", "terrace-s02"]);

    await toggle.press("Enter");
    await input.fill("gate-02");
    if (mobile) {
      const handle = page.locator(".sheet-handle");
      await handle.tap();
      await expect(handle).toHaveAttribute("aria-expanded", "false");
      await expect(input).toHaveCount(0);
      await handle.tap();
      await expect(handle).toHaveAttribute("aria-expanded", "true");
    } else {
      await toggle.press("Enter");
    }
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.press("Enter");
    await expect(input).toHaveValue("");
    await input.fill("gate-02");
    await secondGate.evaluate((row) =>
      window.finderFixture.switchWhileActivating(row),
    );
    await expect(input).toHaveValue("");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAccessibleName("Orchard Entrance ready");
    assert.equal(await selection(), null);
    await page.evaluate(() => window.finderFixture.reopenOriginal());
    await expect(input).toHaveValue("");
    await expect(rows).toHaveCount(39);
    await input.fill("ridge-gate-02");
    await (mobile ? secondGate.tap() : secondGate.click());
    await expect(rows).toHaveCount(0);
    assert.deepEqual(await selection(), ["ridge-gate-02", "terrace-s02"]);
    if (mobile && width < height) {
      const handle = page.locator(".sheet-handle");
      await toggle.tap();
      await input.fill("gate-02");
      await page.getByRole("button", { name: "Play", exact: true }).tap();
      await expect(handle).toHaveAttribute("aria-expanded", "false");
      await handle.tap();
      await expect(input).toHaveValue("");
      await expect(rows).toHaveCount(39);
    }
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(forbiddenRequests, []);
    console.log(
      `${width}×${height} ${mobile ? "touch" : "desktop"}: object finder passed`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}
