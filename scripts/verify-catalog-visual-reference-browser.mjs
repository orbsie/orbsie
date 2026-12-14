import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import sharp from "sharp";

const directory = process.argv[2];
if (!directory) throw Error("Specify a new evidence directory.");
const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:32743").origin;
const assetId = "assetquest.mushroom.fly-agaric-basic";
const sha256 =
  "3bb6e9fcabd6b4f88587305943a7f1012eb570fb47f7f6bdd66299b3ac7640f4";
const description = "Build a tiny sculpture garden.";
const errors = [];
const browser = await chromium.launch({
  executablePath: process.env.TEST_CHROMIUM,
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
await mkdir(directory);

function reserve(id, label, x) {
  return {
    type: "reserve_entity",
    entity: {
      id,
      label,
      position: [x, 0, 0],
      scale: [1, 1, 1],
      color: "#7ebc91",
      stage: "seed",
    },
  };
}
function geometry(id, kind = "mushroom") {
  return { type: "set_geometry", id, geometry: { kind, detail: "refined" } };
}

async function openFixture(freeGenerationProvider, freeGenerationModel) {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 900 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  const requests = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/config")
      return route.fulfill({
        json: { accounts: false, freeGenerationProvider, freeGenerationModel },
      });
    if (url.pathname === "/api/trial")
      return route.fulfill({ json: { enabled: true, remaining: 5, limit: 5 } });
    if (url.pathname === "/api/generate") {
      const payload = route.request().postDataJSON();
      requests.push(payload);
      const commands = payload.selected
        ? [geometry(payload.selected, "crystal")]
        : [
            reserve("first-specimen", "First specimen", -2),
            geometry("first-specimen"),
            reserve("second-specimen", "Second specimen", 2),
            geometry("second-specimen"),
          ];
      return route.fulfill({
        contentType: "application/x-ndjson",
        body:
          [
            ...commands,
            {
              type: "commit_revision",
              message: `Fixture scene ${requests.length} ready.`,
            },
          ]
            .map((command) => JSON.stringify(command))
            .join("\n") + "\n",
      });
    }
    if (
      url.pathname.includes("/generate/") ||
      url.pathname.endsWith("/generate")
    )
      return route.abort();
    return route.continue();
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  const config = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/config",
    { timeout: 120_000 },
  );
  await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await config;
  return { context, page, requests };
}

async function chooseAsset(page, mode) {
  await page.getByRole("button", { name: "Browse model catalog" }).click();
  const dialog = page.getByRole("dialog", { name: "Model catalog" });
  const search = dialog.getByRole("searchbox", {
    name: "Search catalog models",
  });
  await search.fill(assetId, { timeout: 60_000 });
  await expect(
    dialog.getByRole("img", {
      name: "Rendered 3D model of Mushroom / Fly Agaric Basic (textured)",
    }),
  ).toBeVisible({ timeout: 60_000 });
  await dialog.getByRole("button", { name: mode }).click();
  await expect(dialog).toHaveCount(0);
}

async function verifyAttachment(payload) {
  assert.equal(payload.provider, "free");
  assert.match(payload.prompt, /Create an original model from scratch\./);
  assert(payload.prompt.startsWith(description));
  const { catalogVisualReference: reference, project } = payload;
  assert.equal(reference.assetId, assetId);
  assert.equal(reference.sha256, sha256);
  assert.equal(reference.projectId, project.id);
  assert.equal(reference.revision, project.revision);
  assert.equal(reference.selectedId, payload.selected);
  assert.deepEqual(
    reference.images.map(({ angle }) => angle),
    ["front", "three-quarter"],
  );
  assert.notEqual(reference.images[0].image, reference.images[1].image);
  const images = [];
  for (const { angle, image } of reference.images) {
    assert(image.length <= 64 * 1024);
    assert(image.startsWith("data:image/png;base64,"));
    const data = Buffer.from(
      image.slice("data:image/png;base64,".length),
      "base64",
    );
    const pipeline = sharp(data);
    const { width, height, format } = await pipeline.metadata();
    assert.equal(format, "png");
    assert(width > 0 && width <= 512 && height > 0 && height <= 512);
    const { channels } = await pipeline.stats();
    assert(
      channels.slice(0, 3).some(({ max, min }) => max > min),
      "The image contains a rendered model",
    );
    await writeFile(join(directory, `${angle}.png`), data);
    images.push({ angle, width, height, bytes: data.length });
  }
  return images;
}

try {
  const compatible = await openFixture("openai", "gpt-6-astra");
  const { page, requests } = compatible;
  let prompt = page.locator("#prompt");
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  await page.getByRole("button", { name: "OpenAI API", exact: true }).click();
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await prompt.fill(description);
  await chooseAsset(page, "Use as visual reference");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const free = page.getByRole("button", { name: /Use free access/ });
  await expect(free).toBeVisible();
  assert.equal(requests.length, 0);
  await expect(prompt).toHaveValue(new RegExp(assetId.replaceAll(".", "\\.")));
  await free.click();
  await expect(
    page.getByText("Fixture scene 1 ready.", { exact: true }),
  ).toBeVisible({ timeout: 90_000 });
  const images = await verifyAttachment(requests[0]);

  async function selectObject(label) {
    await page
      .getByRole("button", { name: "Show objects", exact: true })
      .click();
    await page.getByRole("button", { name: new RegExp(label) }).click();
  }
  await selectObject("First specimen");
  const editText = "Give the selected object a gentle curve.";
  await prompt.fill(editText);
  await chooseAsset(page, "Use as visual reference");
  await expect(prompt).toHaveValue(
    /Rebuild the selected object \(entity first-specimen\) as an original model/,
  );
  await selectObject("Second specimen");
  await expect(prompt).toHaveValue(editText);
  await prompt.press("Enter");
  await expect.poll(() => requests.length).toBe(2);
  assert.equal(requests[1].selected, "second-specimen");
  assert.equal(requests[1].catalogVisualReference, undefined);
  assert.equal(requests[1].prompt, editText);
  await compatible.context.close();

  const unsupported = await openFixture("openrouter", "openai/gpt-6-astra");
  prompt = unsupported.page.locator("#prompt");
  await prompt.fill(description);
  await chooseAsset(unsupported.page, "Use as visual reference");
  await expect(
    unsupported.page.getByText(
      "Catalog description added. Preview views require a supported model.",
    ),
  ).toBeVisible();
  await prompt.press("Enter");
  await expect.poll(() => unsupported.requests.length).toBe(1);
  assert.equal(unsupported.requests[0].catalogVisualReference, undefined);
  assert.match(
    unsupported.requests[0].prompt,
    /Create an original model from scratch/,
  );
  await unsupported.context.close();

  const removed = await openFixture("openai", "gpt-6-astra");
  prompt = removed.page.locator("#prompt");
  await prompt.fill(description);
  await chooseAsset(removed.page, "Use as visual reference");
  await expect(
    removed.page.getByText("Catalog preview views attached to this draft."),
  ).toBeVisible();
  const previousText = await prompt.inputValue();
  await prompt.fill(description);
  await prompt.fill(previousText);
  await prompt.press("Enter");
  await expect.poll(() => removed.requests.length).toBe(1);
  assert.equal(removed.requests[0].catalogVisualReference, undefined);
  assert.match(
    removed.requests[0].prompt,
    /Create an original model from scratch/,
  );
  await removed.context.close();

  const reuse = await openFixture("openai", "gpt-6-astra");
  prompt = reuse.page.locator("#prompt");
  await prompt.fill(description);
  await chooseAsset(reuse.page, "Draft model placement");
  await prompt.press("Enter");
  await expect.poll(() => reuse.requests.length).toBe(1);
  assert.equal(reuse.requests[0].catalogVisualReference, undefined);
  assert.match(reuse.requests[0].prompt, /Place “Mushroom/);
  await reuse.context.close();

  const failedCapture = await openFixture("openai", "gpt-6-astra");
  await failedCapture.page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      if (this.width === 256 && this.height === 256)
        throw Error("Fixture capture failure");
      return encode.apply(this, args);
    };
  });
  prompt = failedCapture.page.locator("#prompt");
  await prompt.fill(description);
  await chooseAsset(failedCapture.page, "Use as visual reference");
  await expect(
    failedCapture.page.getByText(
      "Catalog description added. Preview views were unavailable.",
    ),
  ).toBeVisible();
  await prompt.press("Enter");
  await expect.poll(() => failedCapture.requests.length).toBe(1);
  assert.equal(failedCapture.requests[0].catalogVisualReference, undefined);
  assert.match(
    failedCapture.requests[0].prompt,
    /Create an original model from scratch/,
  );
  await failedCapture.context.close();

  const campaign = await openFixture("openai", "gpt-6-astra");
  await campaign.page
    .locator("#prompt")
    .fill("Build a campaign with three playable levels.");
  await chooseAsset(campaign.page, "Use as visual reference");
  await expect(
    campaign.page.getByText("Catalog description added for this draft."),
  ).toBeVisible();
  assert.equal(campaign.requests.length, 0);
  await campaign.context.close();

  assert.deepEqual(errors, []);
  await writeFile(
    join(directory, "report.json"),
    JSON.stringify(
      {
        assetId,
        sha256,
        images,
        interceptedGenerationRequests: 6,
        providerRequests: 0,
        errors,
        checks: [
          "A pending free-access submission keeps its live reference",
          "The landing attachment matches the new request's exact project and revision",
          "Changing selected entities removes the old instruction and attachment",
          "A model without verified image support receives the description",
          "Removing and restoring the instruction does not restore its images",
          "Exact model placement carries no images",
          "A failed capture leaves the description and original-only instruction",
          "Campaign drafts show the description-only fallback",
        ],
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
