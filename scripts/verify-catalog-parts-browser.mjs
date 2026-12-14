import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";

const [directory, manifestPath] = process.argv.slice(2);
if (!directory || !manifestPath)
  throw Error(
    "Provide a new evidence directory and the staged Cube Pets manifest.",
  );
const origin = new URL(process.env.TEST_URL ?? "http://127.0.0.1:32743").origin;
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const model = manifest.assets.find(
  ({ id }) => id === "kenney.cube-pets.animal-fox",
);
assert(
  model?.runtimeProfile.parts.some(
    ({ id, name }) => id === "node-3" && name === "tail",
  ),
);
const bytes = await readFile(
  join(
    dirname(manifestPath),
    "objects/catalog/v1/models/sha256",
    `${model.sha256}.glb`,
  ),
);
assert.equal(createHash("sha256").update(bytes).digest("hex"), model.sha256);
const { outputFiles } = await build({
  stdin: {
    contents: `
      export { catalogReferenceFor } from "./src/lib/catalog-reference";
      export { parsePlaybackAsset } from "./src/lib/asset-playback-catalog";
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { catalogReferenceFor, parsePlaybackAsset } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`
);
const inspected = {
  reference: catalogReferenceFor(model),
  playback: parsePlaybackAsset(model),
  source: {
    id: manifest.source.sourceId,
    title: manifest.source.title,
    authorAttribution: manifest.source.authorAttribution,
    sourcePageUrl: manifest.source.sourcePageUrl,
    license: manifest.source.license,
  },
};
const browser = await chromium.launch({
  executablePath: process.env.TEST_CHROMIUM,
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const errors = [];
const calls = [];
await mkdir(directory);

function reserve(id, label, x, behavior) {
  return {
    type: "reserve_entity",
    entity: {
      id,
      label,
      position: [x, 0, 0],
      scale: [1, 1, 1],
      color: "#e89664",
      stage: "seed",
      behavior,
    },
  };
}

async function changedPixels(before, after) {
  const first = await sharp(before).removeAlpha().raw().toBuffer();
  const second = await sharp(after).removeAlpha().raw().toBuffer();
  if (first.length !== second.length) return 0;
  let pixels = 0;
  for (let i = 0; i < first.length; i += 3) {
    const change = [0, 1, 2].some(
      (offset) => Math.abs(first[i + offset] - second[i + offset]) >= 20,
    );
    if (change) pixels++;
  }
  return pixels;
}

try {
  const results = [];
  for (const [name, viewport] of [
    ["desktop", { width: 1360, height: 900 }],
    ["phone", { width: 390, height: 844 }],
  ]) {
    const context = await browser.newContext({
      viewport,
      isMobile: name === "phone",
      hasTouch: name === "phone",
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === model.path)
        return route.fulfill({ contentType: "model/gltf-binary", body: bytes });
      if (
        url.pathname === "/api/catalog/search" &&
        route.request().postDataJSON()?.query === model.id
      ) {
        return route.fulfill({
          json: {
            entries: [
              {
                id: model.id,
                sha256: model.sha256,
                label: model.label,
                style: "stylized",
                sourceId: model.sourceId,
                sourceTitle: manifest.source.title,
                sizeBytes: model.sizeBytes,
                textureCount: model.gltf.textureCount,
              },
            ],
            nextOffset: null,
          },
        });
      }
      if (
        url.pathname === "/api/catalog/inspect" &&
        route.request().postDataJSON()?.assetId === model.id
      )
        return route.fulfill({ json: inspected });
      if (url.pathname === "/api/config")
        return route.fulfill({ json: { accounts: false } });
      if (url.pathname === "/api/trial")
        return route.fulfill({
          json: { enabled: true, remaining: 5, limit: 5 },
        });
      if (url.pathname === "/api/generate") {
        calls.push(route.request().postDataJSON());
        const commands = [
          reserve("fixture-fox", "Fox model", -1),
          {
            type: "set_geometry",
            id: "fixture-fox",
            geometry: {
              kind: "asset",
              assetId: model.id,
              detail: "refined",
            },
          },
          {
            type: "set_catalog_part",
            id: "fixture-fox",
            partId: "node-3",
            edit: { scale: [1, 1, 1.75] },
          },
          reserve("fixture-rock", "Neighbor rock", 1, { type: "solid" }),
          {
            type: "set_geometry",
            id: "fixture-rock",
            geometry: { kind: "rock", detail: "refined" },
          },
          { type: "commit_revision", message: "Catalog parts fixture ready." },
        ];
        return route.fulfill({
          contentType: "application/x-ndjson",
          body:
            commands.map((command) => JSON.stringify(command)).join("\n") +
            "\n",
        });
      }
      if (url.pathname.includes("/generate")) return route.abort();
      return route.continue();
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
    const userText = "Place a small fox in a clearing.";
    await prompt.fill(userText);
    const catalog = page.getByRole("dialog", { name: "Model catalog" });
    const action = catalog.getByRole("button", {
      name: "Edit its parts",
      exact: true,
    });
    const search = catalog.getByRole("searchbox", {
      name: "Search catalog models",
    });
    async function browse(id, label) {
      await page.getByRole("button", { name: "Browse model catalog" }).click();
      await search.fill(id, { timeout: 60_000 });
      const preview = catalog.getByRole("img", {
        name: `Rendered 3D model of ${label}`,
      });
      await expect(preview).toBeVisible({ timeout: 60_000 });
      return preview;
    }

    await browse("kenney.nature.tree-default", "Tree / default");
    await expect(action).toHaveCount(0);
    await search.fill(model.id);
    const preview = catalog.getByRole("img", {
      name: `Rendered 3D model of ${model.label}`,
    });
    await expect(preview).toBeVisible({ timeout: 60_000 });
    await catalog.getByRole("button", { name: "Pause animation" }).click();
    await catalog.getByRole("button", { name: "Rear", exact: true }).click();
    const before = await preview.screenshot({
      path: join(directory, `${name}-source.png`),
    });
    await action.click();
    const part = catalog.getByRole("combobox", { name: "Part", exact: true });
    await expect(part).toBeFocused();
    await expect(part).toHaveValue("node-3");
    await expect(part.locator("option")).toHaveCount(
      model.runtimeProfile.parts.length,
    );
    const tint = catalog.getByLabel("Tint color");
    await tint.fill("#23c8f6");
    await expect
      .poll(async () => changedPixels(before, await preview.screenshot()), {
        timeout: 10_000,
      })
      .toBeGreaterThan(30);
    const tinted = await preview.screenshot({
      path: join(directory, `${name}-tint.png`),
    });
    await catalog
      .getByRole("combobox", { name: "Change", exact: true })
      .selectOption("scale");
    await catalog
      .getByRole("combobox", { name: "Scale axis", exact: true })
      .selectOption("z");
    const slider = catalog.getByRole("slider");
    await slider.press("Home");
    for (let step = 0; step < 25; step++) await slider.press("ArrowRight");
    await expect(slider).toHaveValue("175");
    await expect
      .poll(
        async () => {
          const candidate = await preview.screenshot();
          return Math.min(
            await changedPixels(before, candidate),
            await changedPixels(tinted, candidate),
          );
        },
        { timeout: 10_000 },
      )
      .toBeGreaterThan(30);
    const scaled = await preview.screenshot({
      path: join(directory, `${name}-scale.png`),
    });
    const bounds = await catalog.boundingBox();
    assert(
      bounds && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width,
    );
    await catalog.getByRole("button", { name: "Draft part edit" }).click();
    await expect(catalog).toHaveCount(0);
    await expect(prompt).toBeFocused();
    const initialDraft = await prompt.inputValue();
    assert(initialDraft.startsWith(userText));
    assert(initialDraft.includes(model.sha256));
    assert(initialDraft.includes("“tail” (part node-3) to [1, 1, 1.75]"));
    assert.equal(calls.length, name === "phone" ? 1 : 0);

    if (name === "desktop") {
      await prompt.press("Enter");
      await expect(
        page.getByText("Catalog parts fixture ready.", { exact: true }),
      ).toBeVisible({ timeout: 90_000 });
      async function select(label) {
        await page
          .getByRole("button", { name: "Show objects", exact: true })
          .click();
        await page
          .locator(".object-list")
          .getByRole("button", { name: new RegExp(label) })
          .click();
      }
      const editText = "Refine this object.";
      await select("Fox model");
      await prompt.fill(editText);
      await browse(model.id, model.label);
      await action.click();
      await catalog.getByRole("button", { name: "Draft part edit" }).click();
      await expect(prompt).toHaveValue(
        /Edit “Cube fox”.+on the selected object \(entity fixture-fox\)/s,
      );
      await select("Neighbor rock");
      await expect(prompt).toHaveValue(editText);
      await browse(model.id, model.label);
      await action.click();
      await expect(
        catalog.getByText(
          "Proportion edits are unavailable for this model or its gameplay role.",
        ),
      ).toBeVisible();
      await expect(
        catalog.getByRole("option", { name: "Proportions" }),
      ).toHaveCount(0);
      await catalog.getByRole("button", { name: "Draft part edit" }).click();
      await expect(prompt).toHaveValue(
        /Replace the geometry of the selected object \(entity fixture-rock\).+compatible working behavior/s,
      );
      await prompt.fill("Make an original model from scratch.");
      await browse(model.id, model.label);
      await expect(action).toBeDisabled();
      await catalog
        .getByRole("button", { name: "Close model catalog" })
        .click();
      await expect(prompt).toHaveValue("Make an original model from scratch.");
    }
    results.push({
      viewport: name,
      tintPixels: await changedPixels(before, tinted),
      scalePixels: await changedPixels(before, scaled),
    });
    await context.close();
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].catalogVisualReference, undefined);
  assert.deepEqual(errors, []);
  await writeFile(
    join(directory, "report.json"),
    JSON.stringify(
      {
        modelId: model.id,
        sha256: model.sha256,
        part: { id: "node-3", name: "tail" },
        results,
        interceptedRequests: calls.length,
        providerRequests: 0,
        errors,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
