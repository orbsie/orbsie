import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const directory = process.argv[2];
if (!directory) throw Error("Specify a new evidence directory.");
const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:32743").origin;
const assetId = "assetquest.mushroom.fly-agaric-basic";
const assetLabel = "Mushroom / Fly Agaric Basic (textured)";
const assetButton = { name: /Mushroom \/ Fly Agaric Basic/ };
const executablePath = process.env.TEST_CHROMIUM;
const browser = await chromium.launch({
  executablePath,
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const errors = [];
const generated = [];
await mkdir(directory);
try {
  for (const [name, viewport] of [
    ["desktop", { width: 1360, height: 900 }],
    ["phone", { width: 390, height: 844 }],
  ]) {
    const context = await browser.newContext({
      viewport,
      isMobile: name === "phone",
      hasTouch: name === "phone",
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (/^\/api\/(?:generate|chatgpt\/generate)\b/.test(url.pathname)) {
        generated.push(url.pathname);
        return route.abort();
      }
      return url.origin === origin ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`${name}: ${error.message}`));
    const hydration = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/config",
      { timeout: 120_000 },
    );
    await page.goto(origin, {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    await hydration;
    const prompt = page.locator("#prompt");
    await expect(prompt).toBeVisible({ timeout: 90_000 });
    await prompt.fill("Create a tiny woodland scene.");

    const trigger = page.getByRole("button", { name: "Browse model catalog" });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Model catalog" });
    const search = dialog.getByRole("searchbox", {
      name: "Search catalog models",
    });
    await expect(search).toBeFocused({ timeout: 90_000 });
    await search.fill(assetId);
    const model = dialog.getByRole("img", {
      name: `Rendered 3D model of ${assetLabel}`,
    });
    await expect(model).toBeVisible({ timeout: 60_000 });
    const front = dialog.getByRole("button", { name: "Front", exact: true });
    const rear = dialog.getByRole("button", { name: "Rear", exact: true });
    await front.click();
    await expect(front).toHaveAttribute("aria-pressed", "true");
    const frontView = await model.screenshot({
      path: join(directory, `${name}-front.png`),
    });
    await rear.click();
    await expect(rear).toHaveAttribute("aria-pressed", "true");
    const rearView = await model.screenshot({
      path: join(directory, `${name}-rear.png`),
    });
    assert(
      !frontView.equals(rearView),
      `Front and rear preview differ on ${name}`,
    );

    await dialog.getByText("Model details and credits").click();
    await expect(dialog.getByRole("link", { name: "CC0-1.0" })).toBeVisible();
    await expect(dialog.getByText(assetId, { exact: true })).toBeVisible();
    await dialog.getByText("Model details and credits").click();
    await dialog
      .getByRole("button", { name: "Pin model", exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Pin model", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    const bounds = await dialog.boundingBox();
    assert(
      bounds && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width,
    );
    await page.screenshot({ path: join(directory, `${name}-browser.png`) });

    await search.focus();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(prompt).toHaveValue("Create a tiny woodland scene.");

    await trigger.click();
    await dialog.getByRole("button", { name: "Pinned", exact: true }).click();
    await expect(dialog.getByRole("button", assetButton)).toBeVisible();
    await dialog
      .getByRole("button", { name: "Use as visual reference" })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(
      /^Create a tiny woodland scene\.\n\nCreate an original model from scratch\./,
    );

    // Replace the browser-added note while retaining the user's own request.
    await trigger.click();
    await dialog.getByRole("button", { name: "Pinned", exact: true }).click();
    await dialog.getByRole("button", { name: "Draft model placement" }).click();
    await expect(prompt).toHaveValue(
      /^Create a tiny woodland scene\.\n\nPlace “Mushroom \/ Fly Agaric Basic \(textured\)” \(catalog asset assetquest\.mushroom\.fly-agaric-basic, SHA-256 [a-f0-9]{64}\)\.$/,
    );

    // The separate gallery reads the same local model preferences after navigation.
    await page.goto(`${origin}/catalog`, {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    await expect(
      page.getByRole("heading", { name: "Model catalog", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("button", assetButton)).toBeVisible({
      timeout: 60_000,
    });
    await page.getByRole("button", { name: "Pinned", exact: true }).click();
    await expect(page.getByRole("button", assetButton)).toBeVisible();
    await page.getByRole("button", { name: "Hide model", exact: true }).click();
    await expect(page.getByText("Pin models to find them here.")).toBeVisible();
    await page.getByRole("button", { name: "Hidden", exact: true }).click();
    await expect(page.getByRole("button", assetButton)).toBeVisible();
    await page.getByRole("button", { name: "Show model", exact: true }).click();
    await expect(page.getByText("Hidden models appear here.")).toBeVisible();
    await context.close();
  }
  assert.deepEqual(generated, []);
  assert.deepEqual(errors, []);
  await writeFile(
    join(directory, "report.json"),
    JSON.stringify(
      {
        origin,
        checks: [
          "desktop and phone gallery",
          "distinct front and rear renders of approved GLB",
          "source credit and license",
          "pin and hide persistence",
          "keyboard dismissal and focus restoration",
          "editor draft preservation and explicit use modes",
        ],
        generationRequests: 0,
        errors,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
