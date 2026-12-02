#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import sharp from "sharp";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";

const output = process.argv[2];
if (!output) throw Error("Provide a new evidence directory.");
await mkdir(output);
const editor = new URL(process.env.TEST_URL ?? "http://localhost:3167");
const software = process.env.ORBSIE_RENDERER === "software";
const prompt =
  "Build a slate display block with a magenta sticker and an oak badge on top.";
const edit =
  "Make the sticker an open ring and move the block and its display group.";
const atlas = { u0: 0.25, v0: 0.125, u1: 0.75, v1: 0.375 };
const sticker = {
  type: "set_surface_decal",
  id: "ink",
  targetId: "block",
  label: "Magenta sticker",
  position: [-0.55, 0.2, 0],
  normal: [0, 1, 0],
  shape: "ellipse",
  width: 1.55,
  height: 1.75,
  color: "#ff00ff",
};
const badge = {
  ...sticker,
  id: "badge",
  label: "Oak badge",
  position: [0.85, 0.2, 0],
  shape: "rectangle",
  width: 0.9,
  height: 0.9,
  surface: {
    id: "white-oak-grain",
    atlas,
    uvTransform: { rotationDegrees: 90 },
  },
};
const build = [
  {
    type: "create_group",
    group: { id: "display", label: "Display group", position: [0, 0, 0] },
  },
  {
    type: "reserve_entity",
    entity: {
      id: "block",
      label: "Slate block",
      parentId: "display",
      position: [0, 0.9, 0],
    },
  },
  {
    type: "set_geometry",
    id: "block",
    geometry: {
      kind: "custom",
      parts: [
        {
          shape: "box",
          scale: [3.4, 0.4, 2.5],
          position: [0, 0, 0],
          color: "#38526a",
        },
      ],
    },
  },
  sticker,
  badge,
  { type: "commit_revision", message: "Applied two decals." },
];
const move = [
  {
    type: "set_group_transform",
    id: "display",
    position: [1.5, 0, -0.5],
    rotation: [0, 0.45, 0],
  },
  { type: "set_transform", id: "block", position: [0.2, 1.05, 0.2] },
  { ...sticker, shape: "ring", rollDegrees: 18 },
  {
    type: "commit_revision",
    message: "Moved the display and updated the sticker.",
  },
];

const browser = await chromium.launch({
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const report = { software, prompt, edit, pageErrors: [], checks: {} };
let server;
let page;
function attachErrorListener(page) {
  page.on("pageerror", (error) => {
    if (
      software &&
      /THREE\.WebGLRenderer: Error creating WebGL context/.test(error.message)
    )
      return;
    report.pageErrors.push(error.message);
  });
}
async function context() {
  const result = await browser.newContext({
    viewport: { width: 1120, height: 750 },
    reducedMotion: "reduce",
  });
  if (software)
    await result.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        return /^webgl|^experimental-webgl/.test(kind)
          ? null
          : getContext.call(this, kind, ...args);
      };
    });
  return result;
}
async function checkSticker(page, filename, ring = false) {
  let screenshot;
  const canvas = page
    .locator(software ? ".software-world canvas" : "canvas")
    .first();
  await expect(canvas).toBeVisible();
  await expect
    .poll(
      async () => {
        screenshot = await canvas.screenshot();
        const { data, info } = await sharp(screenshot)
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const isInk = (i) =>
          data[i] > 110 &&
          data[i + 2] > 110 &&
          data[i] > 2 * data[i + 1] &&
          data[i + 2] > 2 * data[i + 1];
        let pixels = 0,
          left = info.width,
          right = -1,
          top = info.height,
          bottom = -1;
        for (let i = 0; i < data.length; i += info.channels) {
          if (!isInk(i)) continue;
          pixels++;
          const index = i / info.channels;
          const x = index % info.width;
          const y = Math.floor(index / info.width);
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
        const center =
          Math.floor((left + right) / 2) +
          info.width * Math.floor((top + bottom) / 2);
        const coverage = pixels / ((right - left + 1) * (bottom - top + 1));
        const openCenter = !isInk(center * info.channels);
        report.checks[filename] = { pixels, coverage, openCenter };
        return (
          pixels > 45 && coverage > (ring ? 0.37 : 0.6) && openCenter === ring
        );
      },
      { timeout: 12_000 },
    )
    .toBe(true);
  await writeFile(join(output, filename), screenshot);
}

try {
  const contextEditor = await context();
  await contextEditor.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, limit: 25, remaining: 25 } }),
  );
  await contextEditor.route("**/api/config", (route) =>
    route.fulfill({ json: { accounts: false } }),
  );
  let requests = 0;
  await contextEditor.route("**/api/generate", (route) => {
    const commands = ++requests === 1 ? build : move;
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: commands.map(JSON.stringify).join("\n") + "\n",
    });
  });
  page = await contextEditor.newPage();
  attachErrorListener(page);
  editor.hash = `builder=${encodeURIComponent(JSON.stringify({ url: "http://127.0.0.1:9999", token: "a".repeat(43) }))}`;
  await page.goto(editor.href);
  await expect(
    page.locator(software ? ".software-world canvas" : "canvas").first(),
  ).toBeVisible();
  await page.getByPlaceholder("What experience to build?").fill(prompt);
  await page.getByRole("button", { name: "Create", exact: true }).click();

  async function savedDecal(shape) {
    let project;
    await expect
      .poll(
        async () => {
          project = (await storageSnapshot(page)).project;
          return project?.entities.find(({ id }) => id === sticker.id)?.geometry
            ?.shape;
        },
        { timeout: 30_000 },
      )
      .toBe(shape);
    return project;
  }
  const before = await savedDecal("ellipse");
  await checkSticker(page, "ellipse.png");
  await page.getByRole("button", { name: "Show objects", exact: true }).click();
  await page.getByRole("button", { name: /^Magenta sticker/ }).click();
  await page.locator("#prompt").fill(edit);
  await page.getByRole("button", { name: "Change this", exact: true }).click();
  const after = await savedDecal("ring");
  const find = (project, id) =>
    project.entities.find((entity) => entity.id === id);
  assert.deepEqual(
    find(after, "block").geometry,
    find(before, "block").geometry,
  );
  assert.deepEqual(find(after, "badge"), find(before, "badge"));
  assert.deepEqual(find(after, "ink").position, sticker.position);
  assert.deepEqual(after.groups[0].position, move[0].position);
  assert.deepEqual(find(after, "block").position, move[1].position);
  await page.reload();
  await savedDecal("ring");
  const resume = page.getByRole("button", { name: "Continue your saved world" });
  const frame = page.getByRole("button", { name: "Frame content" });
  await expect(resume.or(frame)).toBeVisible();
  if (await resume.isVisible()) await resume.click();
  await frame.click();
  await checkSticker(page, "ring-reloaded.png", true);

  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  async function download(button, path) {
    const event = page.waitForEvent("download", { timeout: 40_000 });
    await page.getByRole("button", { name: button }).click();
    await (await event).saveAs(join(output, path));
    return readFile(join(output, path));
  }
  const glb = await download(/^Download 3D model/, "display.glb");
  const gltf = JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12)));
  const index = (name) => gltf.nodes.findIndex((node) => node.name === name);
  const node = (name) => gltf.nodes[index(name)];
  assert(node("Display group").children.includes(index("Slate block")));
  for (const name of ["Magenta sticker", "Oak badge"])
    assert(node("Slate block").children.includes(index(name)));
  assert.equal(gltf.images.length, 3);
  report.checks.glbParent = node("Slate block").name;

  const zip = unzipSync(await download(/^Download your world/, "world.zip"));
  const saved = JSON.parse(strFromU8(zip["project.json"]));
  assert.deepEqual(
    find(saved, "ink"),
    JSON.parse(JSON.stringify(find(after, "ink"))),
  );
  assert.deepEqual(find(saved, "badge").surface.atlas, atlas);
  const { sha256 } = saved.surfaceMaterialIndex.materials[0];
  const material = `materials/${sha256}.pbr`;
  assert.equal(
    createHash("sha256").update(zip[material]).digest("hex"),
    sha256,
  );

  const served = new Set();
  const mime = {
    html: "text/html",
    js: "text/javascript",
    css: "text/css",
    json: "application/json",
  };
  server = createServer((request, response) => {
    const path =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    if (!zip[path]) return response.writeHead(404).end();
    served.add(path);
    response
      .writeHead(200, {
        "content-type":
          mime[path.split(".").at(-1)] ?? "application/octet-stream",
      })
      .end(zip[path]);
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const playerOrigin = `http://127.0.0.1:${server.address().port}`;
  const playerContext = await context();
  const external = [];
  await playerContext.route("**/*", (route) => {
    if (new URL(route.request().url()).origin === playerOrigin)
      return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  const player = await playerContext.newPage();
  attachErrorListener(player);
  await player.goto(playerOrigin);
  await expect(player.locator('main[data-ready="true"]')).toBeVisible();
  await checkSticker(player, "ring-offline.png", true);
  assert(served.has(material));
  assert.deepEqual(external, []);
  assert.deepEqual(report.pageErrors, []);
  assert.equal(requests, 2);
  report.checks.offline = true;
  report.checks.material = sha256;
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = String(error);
  if (page && !page.isClosed())
    await page
      .screenshot({ path: join(output, "failure.png") })
      .catch(() => undefined);
  process.exitCode = 1;
} finally {
  await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await writeFile(
    join(output, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report));
}
