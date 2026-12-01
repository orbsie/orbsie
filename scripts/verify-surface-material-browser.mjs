#!/usr/bin/env node
// Verify material assignment, replacement, reload, and self-contained exports.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { unzipSync, strFromU8 } from "fflate";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
const origin = process.env.TEST_URL ?? "http://localhost:3048";
const materialFile = new URL(
  "../src/lib/surface-material-library.json",
  import.meta.url,
);
const materials = JSON.parse(await readFile(materialFile)).materials;
const byId = (id) => materials.find((entry) => entry.id === id);
const output = process.argv[2];
if (!output) throw Error("Provide a new evidence directory.");
await mkdir(output);
const live = process.env.ORBSIE_SURFACE_LIVE_RECORDS
  ? JSON.parse(await readFile(process.env.ORBSIE_SURFACE_LIVE_RECORDS))
  : undefined;
const liveEdit = process.env.ORBSIE_SURFACE_LIVE_EDIT_RECORDS
  ? JSON.parse(await readFile(process.env.ORBSIE_SURFACE_LIVE_EDIT_RECORDS))
  : undefined;
const id =
  live?.find((record) => record.type === "set_surface")?.id ?? "plinth";
const initial =
  live?.find((record) => record.type === "set_surface")?.surface.id ??
  "white-oak-grain";
const legacy = process.env.ORBSIE_SURFACE_LEGACY_PLAYBACK === "1";
const slotted = process.env.ORBSIE_SURFACE_SLOTS === "1";
const editSlot =
  live?.find((record) => record.type === "set_surface")?.slot ??
  (slotted ? "tabletop" : undefined);
const baseFinish = "green-veined-marble";
const edited =
  liveEdit?.find((record) => record.type === "set_surface")?.surface.id ??
  process.env.ORBSIE_TEST_SURFACE_EDIT_ID ??
  (legacy ? "green-veined-marble" : "kiln-fired-herringbone");
const finishLabel = byId(edited).label;
const label =
  live?.find((record) => record.entity?.id === id)?.entity.label ??
  "Gallery Plinth";
const materialPath = (id) => `materials/${byId(id).sha256}.pbr`;
const assignment = (id) => ({
  type: "set_surface",
  ...(editSlot ? { slot: editSlot } : {}),
  surface: { id, repeatMeters: 1.2 },
});
const selectedSurface = (entity) =>
  editSlot
    ? entity?.surfaceSlots?.find(({ slot }) => slot === editSlot)?.surface
    : entity?.surface;
const fixture = [
  {
    type: "reserve_entity",
    entity: {
      id,
      label,
      position: [0, 1.05, 0],
      scale: [1, 1, 1],
      color: "#cfa779",
      stage: "seed",
    },
  },
  {
    type: "set_geometry",
    id,
    geometry: {
      kind: "generated",
      detail: "refined",
      job: {
        backend: "browser-manifold",
        recipe: {
          version: 1,
          revision: 0,
          output: slotted ? "assembly" : "plinth",
          nodes: slotted
            ? [
                { kind: "box", id: "body", size: [2.6, 1.8, 1.8] },
                {
                  kind: "material",
                  id: "base",
                  input: "body",
                  color: "#315849",
                },
                { kind: "box", id: "board", size: [3.1, 0.23, 2.3] },
                {
                  kind: "transform",
                  id: "raised",
                  input: "board",
                  position: [0, 0.99, 0],
                  rotation: [0, 0, 0],
                  scale: [1, 1, 1],
                },
                {
                  kind: "material",
                  id: "tabletop",
                  input: "raised",
                  color: "#d5ad77",
                },
                {
                  kind: "boolean",
                  id: "assembly",
                  operation: "union",
                  operands: ["base", "tabletop"],
                },
              ]
            : [{ kind: "box", id: "plinth", size: [3.1, 2, 2.3] }],
        },
      },
    },
  },
  { ...assignment(initial), id },
  ...(slotted
    ? [
        {
          type: "set_surface",
          id,
          slot: "base",
          surface: { id: baseFinish, repeatMeters: 0.9 },
        },
      ]
    : []),
  { type: "commit_revision", message: "White oak plinth ready." },
];
const browser = await chromium.launch({
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const report = {
  origin,
  software: process.env.ORBSIE_RENDERER === "software",
  liveReplay: Boolean(live || liveEdit),
  pageErrors: [],
  screenshots: [],
  checks: {},
};
let server;
let page;
function notePageError(error) {
  if (
    report.software &&
    /THREE\.WebGLRenderer: Error creating WebGL context/.test(error.message)
  )
    return;
  report.pageErrors.push(error.message);
}
async function selectRenderer(context) {
  if (!report.software) return;
  await context.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, attributes) {
      if (["webgl", "webgl2", "experimental-webgl"].includes(kind)) return null;
      return getContext.call(this, kind, attributes);
    };
  });
}
try {
  const context = await browser.newContext({
    viewport: { width: 1120, height: 750 },
    reducedMotion: "reduce",
  });
  await selectRenderer(context);
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, limit: 25, remaining: 25 } }),
  );
  await context.route("**/api/config", (route) =>
    route.fulfill({
      json: { accounts: false, groundedAuthoringProgress: true },
    }),
  );
  let requests = 0;
  await context.route("**/api/generate", async (route) => {
    const request = route.request().postDataJSON();
    assert.equal(request.browserModeling, true);
    const commands =
      ++requests === 1
        ? (live ?? fixture)
        : (liveEdit ?? [
            {
              ...assignment(edited),
              id,
            },
            {
              type: "commit_revision",
              message: `The plinth now uses ${finishLabel}.`,
            },
          ]);
    await route.fulfill({
      contentType: "application/x-ndjson",
      body: commands.map(JSON.stringify).join("\n") + "\n",
    });
  });
  page = await context.newPage();
  page.setDefaultTimeout(32_000);
  page.on("pageerror", notePageError);
  const responseForMaterial = (id) =>
    page
      .waitForResponse(
        (response) =>
          response.url().endsWith(materialPath(id)) && response.ok(),
      )
      .catch((error) => error);
  async function verifyMaterialResponse(response) {
    const result = await response;
    if (result instanceof Error) throw result;
  }
  const entry = new URL(origin);
  entry.hash = `builder=${encodeURIComponent(JSON.stringify({ url: "http://127.0.0.1:9999", token: "a".repeat(43) }))}`;
  await page.goto(entry.href);
  await expect(
    page.locator(report.software ? ".software-world canvas" : "canvas"),
  ).toBeVisible();
  const initialResponse = responseForMaterial(initial);
  await page
    .getByPlaceholder("What experience to build?")
    .fill("Create this plinth in white oak.");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  async function savedSurface(surface) {
    let project;
    await expect
      .poll(
        async () => {
          project = (await storageSnapshot(page)).project;
          if (
            await page
              .getByRole("button", { name: "Download diagnostics" })
              .isVisible()
          )
            throw Error("The editor rejected a fixture command.");
          const e = project?.entities.find((entity) => entity.id === id);
          return e?.geometry?.model?.sha256 && selectedSurface(e)?.id;
        },
        { timeout: 40_000 },
      )
      .toBe(surface);
    return project;
  }
  const first = await savedSurface(initial);
  await verifyMaterialResponse(initialResponse);
  const before = first.entities.find((e) => e.id === id);
  await expect(
    page.getByRole("button", { name: "Show objects", exact: true }),
  ).toBeEnabled();
  await page.waitForTimeout(1300);
  await page.screenshot({ path: `${output}/oak.png` });
  await page.getByRole("button", { name: "Show objects", exact: true }).click();
  await page.getByRole("button", { name: label }).click();
  const editResponse = responseForMaterial(edited);
  await page.locator("#prompt").fill(`Apply ${finishLabel} to this plinth.`);
  await page.getByRole("button", { name: "Change this", exact: true }).click();
  const after = await savedSurface(edited);
  await verifyMaterialResponse(editResponse);
  assert.deepEqual(
    after.entities.find((e) => e.id === id).geometry,
    before.geometry,
  );
  report.checks.unchangedMesh = before.geometry.model.sha256;
  if (slotted) {
    const otherSurfaces = (world) =>
      world.entities
        .find((e) => e.id === id)
        .surfaceSlots.filter(({ slot }) => slot !== editSlot);
    assert.deepEqual(otherSurfaces(after), otherSurfaces(first));
    assert.equal(otherSurfaces(after)[0].surface.id, baseFinish);
    report.checks.unchangedSlot = baseFinish;
  }

  const reloadResponse = responseForMaterial(edited);
  await page.reload();
  await savedSurface(edited);
  await verifyMaterialResponse(reloadResponse);
  await expect(
    page.getByRole("button", { name: "Share Orb", exact: true }),
  ).toBeEnabled();
  await page.waitForTimeout(1300);
  await page.screenshot({ path: `${output}/material-reloaded.png` });
  report.checks.reloaded = true;
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  async function download(button, target) {
    const event = page.waitForEvent("download", { timeout: 40_000 });
    await page.getByRole("button", { name: button }).click();
    const file = await event;
    await file.saveAs(`${output}/${target}`);
    return readFile(`${output}/${target}`);
  }
  const glb = await download(/^Download 3D model/, "plinth.glb");
  assert.equal(glb.toString("ascii", 0, 4), "glTF");
  const gltf = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
  const textured = gltf.meshes
    .flatMap((mesh) => mesh.primitives)
    .filter((primitive) => primitive.attributes.TEXCOORD_0 !== undefined);
  const maps = textured
    .map(({ material }) => gltf.materials[material])
    .filter(
      (m) =>
        m.pbrMetallicRoughness?.baseColorTexture &&
        m.pbrMetallicRoughness.metallicRoughnessTexture &&
        m.normalTexture &&
        m.occlusionTexture,
    );
  assert(maps.length > 0);
  if (slotted) {
    assert.deepEqual(maps.map(({ name }) => name).sort(), [
      "orbsie:material:base",
      "orbsie:material:tabletop",
    ]);
    assert.equal(gltf.images.length, 6);
  }
  assert((gltf.images ?? []).length >= 3);
  assert(
    gltf.images.every(
      (image) => image.uri === undefined && Number.isInteger(image.bufferView),
    ),
  );
  report.checks.glb = {
    embeddedImages: gltf.images.length,
    texturedPrimitives: maps.length,
  };
  const zip = unzipSync(await download(/^Download your world/, "world.zip"));
  const saved = JSON.parse(strFromU8(zip["project.json"]));
  assert.equal(
    selectedSurface(saved.entities.find((e) => e.id === id)).id,
    edited,
  );
  const materialIds = [
    ...new Set(
      saved.entities.flatMap(({ surface, surfaceSlots }) => [
        ...(surface ? [surface.id] : []),
        ...(surfaceSlots?.map(({ surface }) => surface.id) ?? []),
      ]),
    ),
  ].sort();
  const expectedMaterials = materialIds.map(materialPath).sort();
  assert.deepEqual(
    Object.keys(zip)
      .filter((file) => file.startsWith("materials/"))
      .sort(),
    expectedMaterials,
  );
  for (const path of expectedMaterials)
    assert.equal(
      createHash("sha256").update(zip[path]).digest("hex"),
      path.slice(10, -4),
    );
  const expectedIndex = materialIds.map((id) => {
    const { sha256, bytes, size, repeatMeters } = byId(id);
    return { id, sha256, bytes, size, repeatMeters };
  });
  assert.deepEqual(saved.surfaceMaterialIndex, {
    version: 1,
    materials: expectedIndex,
  });
  if (legacy) {
    delete saved.surfaceMaterialIndex;
    zip["project.json"] = new TextEncoder().encode(JSON.stringify(saved));
  }
  report.checks.scopedIndex = {
    count: expectedIndex.length,
    legacyFallback: legacy,
  };
  const generatedPath = `models/generated/${before.geometry.model.sha256}.glb`;
  assert(zip[generatedPath]);
  assert.equal(
    createHash("sha256").update(zip[generatedPath]).digest("hex"),
    before.geometry.model.sha256,
  );
  report.checks.zip = expectedMaterials;
  const served = new Set();
  server = createServer((request, response) => {
    const path =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    if (!zip[path]) return response.writeHead(404).end();
    served.add(path);
    const type =
      {
        html: "text/html",
        js: "text/javascript",
        css: "text/css",
        json: "application/json",
        wasm: "application/wasm",
        glb: "model/gltf-binary",
      }[path.split(".").at(-1)] ?? "application/octet-stream";
    response.writeHead(200, { "Content-Type": type }).end(zip[path]);
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const playerOrigin = `http://127.0.0.1:${server.address().port}`;
  const standalone = await browser.newContext({
    viewport: { width: 1120, height: 750 },
    reducedMotion: "reduce",
  });
  await selectRenderer(standalone);
  const external = [];
  await standalone.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === playerOrigin)
      return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  const player = await standalone.newPage();
  player.on("pageerror", notePageError);
  await player.goto(playerOrigin);
  await expect(player.locator('main[data-ready="true"]')).toBeVisible({
    timeout: 30_000,
  });
  if (report.software)
    await expect(player.locator(".software-world canvas")).toBeVisible({
      timeout: 10_000,
    });
  await expect
    .poll(
      () =>
        expectedMaterials.every((path) => served.has(path)) &&
        served.has(generatedPath),
    )
    .toBe(true);
  await expect(
    player.getByText(/could not be loaded|could not open/i),
  ).toHaveCount(0);
  await player.waitForTimeout(1500);
  await player.screenshot({ path: `${output}/offline.png` });
  assert.deepEqual(external, []);
  assert.deepEqual(report.pageErrors, []);
  assert.equal(requests, 2);
  report.checks.offline = true;
  report.screenshots = ["oak.png", "material-reloaded.png", "offline.png"];
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = String(error);
  if (page && !page.isClosed()) {
    report.editor = await page
      .locator("main")
      .innerText()
      .then((text) => text.slice(-1600))
      .catch(() => undefined);
    await page
      .screenshot({ path: `${output}/failure.png` })
      .catch(() => undefined);
    const diagnostics = page.getByRole("button", {
      name: "Download diagnostics",
    });
    if (await diagnostics.isVisible()) {
      const download = page
        .waitForEvent("download", { timeout: 3000 })
        .catch(() => undefined);
      await diagnostics.click().catch(() => undefined);
      await (await download)?.saveAs(`${output}/failure-diagnostics.json`);
      const retry = page
        .waitForRequest(
          (request) => new URL(request.url()).pathname === "/api/generate",
          { timeout: 3000 },
        )
        .catch(() => undefined);
      await page
        .getByRole("button", { name: "Try again" })
        .click()
        .catch(() => undefined);
      report.modelingFeedback = (await retry)?.postDataJSON()?.modelingFeedback;
    }
  }
  process.exitCode = 1;
} finally {
  await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await writeFile(
    `${output}/report.json`,
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report));
}
