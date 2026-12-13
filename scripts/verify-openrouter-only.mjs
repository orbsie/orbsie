import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const base = process.env.TEST_URL ?? "http://127.0.0.1:3187";
const browser = await chromium.launch({
  args: [
    "--no-sandbox",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
try {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => {
      localStorage.setItem(
        "orbsie-chatgpt-startup-v1",
        JSON.stringify({
          version: 1,
          provider: "chatgpt-hosted",
          tier: "Quality",
        }),
      );
    });
    const retiredRequests = [];
    await context.route("**/api/**", (route) => {
      const url = new URL(route.request().url());
      if (
        url.pathname.startsWith("/api/chatgpt") ||
        url.searchParams.get("provider") === "gateway"
      )
        retiredRequests.push(url.pathname);
      if (url.pathname === "/api/config")
        return route.fulfill({
          json: {
            accounts: true,
            publishing: true,
            chatgptHosted: true,
            chatgptGeneration: true,
          },
        });
      if (url.pathname === "/api/trial")
        return route.fulfill({
          json: { enabled: true, remaining: 0, limit: 10 },
        });
      if (url.pathname === "/api/auth/get-session")
        return route.fulfill({ json: null });
      if (url.pathname === "/api/models")
        return route.fulfill({ json: { models: [] } });
      return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base);
    await page
      .getByRole("button", { name: "Connections", exact: true })
      .click();
    const dialog = page.locator("dialog.modal");
    await expect(
      dialog.getByRole("button", {
        name: "Connect with OpenRouter",
        exact: true,
      }),
    ).toBeVisible();
    await expect(dialog).not.toContainText(/ChatGPT|Gateway/);
    await expect(
      dialog.getByRole("combobox", { name: "Provider", exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    const prompt = page.getByPlaceholder("What experience to build?");
    await prompt.fill("A clockwork garden with a puzzle gate");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".connection-choice button")).toHaveCount(1);
    await expect(dialog).not.toContainText(/ChatGPT|Gateway/);
    await expect(prompt).toHaveValue("A clockwork garden with a puzzle gate");
    assert.equal(
      await page.evaluate(() =>
        localStorage.getItem("orbsie-chatgpt-startup-v1"),
      ),
      null,
    );
    assert.deepEqual(retiredRequests, []);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log(
    "PASS: desktop/mobile OpenRouter-only connections, exhausted-free path, draft preservation, and retired startup suppression (fixtures; zero model calls)",
  );
} finally {
  await browser.close();
}
