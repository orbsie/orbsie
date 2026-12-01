#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect, webkit } from "@playwright/test";
import { Box3, Euler, Matrix4, Quaternion, Vector3 } from "three";

const origin = new URL(process.env.TEST_URL ?? "http://localhost:3147").origin;
const evidence = process.argv[2];
const engine =
  process.env.ORBSIE_EXPORT_BROWSER === "webkit" ? webkit : chromium;
const prompt = "Compose the private model export fixture";
const reserve = (id, label, position, transform = {}) => ({
  type: "reserve_entity",
  entity: {
    id,
    label,
    position,
    stage: "seed",
    color: "#efd0ad",
    ...transform,
  },
});
const geometry = (id, value) => ({ type: "set_geometry", id, geometry: value });
const commands = [
  {
    type: "create_group",
    group: {
      id: "display",
      label: "Display",
      position: [2, 1, -1],
      scale: [2, 1, 0.5],
    },
  },
  reserve("case", "Brass case", [1, 0, 0], {
    parentId: "display",
    rotation: [0, Math.PI / 4, 0],
  }),
  geometry("case", {
    kind: "custom",
    parts: [
      { shape: "box", position: [0, 0, 0], scale: [1, 1, 1], color: "#d9a740" },
    ],
  }),
  reserve("mushroom", "Textured mushroom", [-2, 0, 0]),
  geometry("mushroom", {
    kind: "asset",
    assetId: "assetquest.mushroom.fly-agaric-basic",
  }),
  reserve("ring", "Baked bronze ring", [0, 1, 3]),
  geometry("ring", {
    kind: "generated",
    detail: "refined",
    job: {
      backend: "browser-manifold",
      recipe: {
        version: 1,
        revision: 0,
        output: "ring",
        nodes: [
          { id: "outer", kind: "cylinder", radius: 1, depth: 0.3, axis: "y" },
          { id: "inner", kind: "cylinder", radius: 0.7, depth: 0.5, axis: "y" },
          {
            id: "ring",
            kind: "boolean",
            operation: "subtract",
            operands: ["outer", "inner"],
          },
        ],
      },
    },
  }),
  { type: "commit_revision", message: "Fixture complete." },
];

function inspectGlb(bytes) {
  assert.equal(bytes.toString("ascii", 0, 4), "glTF");
  assert.equal(bytes.readUInt32LE(4), 2);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  assert.equal(bytes.toString("ascii", 16, 20), "JSON");
  const binHeader = 20 + bytes.readUInt32LE(12);
  const jsonText = bytes.toString("utf8", 20, binHeader);
  assert(!jsonText.includes(prompt));
  assert(!jsonText.includes("Fixture complete."));
  assert.equal(bytes.readUInt32LE(binHeader + 4), 0x004e4942);
  assert.equal(bytes.readUInt32LE(binHeader) + binHeader + 8, bytes.length);
  const document = JSON.parse(jsonText);
  assert(document.buffers.every(({ uri }) => uri === undefined));
  for (const mesh of document.meshes) {
    for (const primitive of mesh.primitives) {
      const count = document.accessors[primitive.attributes.POSITION].count;
      for (const [attribute, index] of Object.entries(primitive.attributes)) {
        assert.match(attribute, /^(POSITION|NORMAL|COLOR_0|TEXCOORD_\d+)$/);
        assert.equal(document.accessors[index].count, count);
      }
    }
  }
  for (const image of document.images ?? []) {
    assert.equal(image.uri, undefined);
    const view = document.bufferViews[image.bufferView];
    const start = binHeader + 8 + (view.byteOffset ?? 0);
    assert.equal(image.mimeType, "image/png");
    assert.equal(
      bytes.subarray(start, start + 8).toString("hex"),
      "89504e470d0a1a0a",
    );
  }
  return { document, binary: bytes.subarray(binHeader + 8) };
}

function boxBounds(artifact, label) {
  const { document, binary } = artifact;
  const local = (node) =>
    node.matrix
      ? new Matrix4().fromArray(node.matrix)
      : new Matrix4().compose(
          new Vector3().fromArray(node.translation ?? [0, 0, 0]),
          new Quaternion().fromArray(node.rotation ?? [0, 0, 0, 1]),
          new Vector3().fromArray(node.scale ?? [1, 1, 1]),
        );
  function visit(index, parent) {
    const node = document.nodes[index];
    const world = parent.clone().multiply(local(node));
    if (node.name === label && node.mesh !== undefined) {
      const bounds = new Box3();
      for (const primitive of document.meshes[node.mesh].primitives) {
        const accessor = document.accessors[primitive.attributes.POSITION];
        const view = document.bufferViews[accessor.bufferView];
        assert.equal(accessor.componentType, 5126);
        assert.equal(accessor.type, "VEC3");
        const base = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
        for (let i = 0; i < accessor.count; i++) {
          const offset = base + i * (view.byteStride ?? 12);
          bounds.expandByPoint(
            new Vector3(
              ...[0, 4, 8].map((d) => binary.readFloatLE(offset + d)),
            ).applyMatrix4(world),
          );
        }
      }
      return bounds;
    }
    for (const child of node.children ?? []) {
      const bounds = visit(child, world);
      if (bounds) return bounds;
    }
  }
  for (const root of document.scenes[document.scene].nodes) {
    const bounds = visit(root, new Matrix4());
    if (bounds) return bounds;
  }
  assert.fail(`Could not find ${label} in the exported model`);
}

const browser = await engine.launch(
  engine === chromium
    ? {
        args: [
          "--use-gl=angle",
          "--use-angle=swiftshader",
          "--enable-unsafe-swiftshader",
        ],
      }
    : { executablePath: process.env.ORBSIE_EXPORT_BROWSER_EXECUTABLE },
);
try {
  if (evidence) await mkdir(evidence);
  const context = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1280, height: 850 },
    serviceWorkers: "block",
  });
  const external = [];
  let generateRequests = 0;
  await context.route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === origin)
      await route.fallback();
    else {
      external.push(new URL(route.request().url()).origin);
      await route.abort();
    }
  });
  await context.route("**/api/config", (route) =>
    route.fulfill({ json: { groundedAuthoringProgress: true } }),
  );
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 10, limit: 10 } }),
  );
  await context.route("**/api/generate", async (route) => {
    ++generateRequests;
    await route.fulfill({
      contentType: "application/x-ndjson",
      body: commands.map((command) => JSON.stringify(command) + "\n").join(""),
    });
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(origin);
  await expect(
    page.getByRole("button", { name: "10 free prompts", exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.locator('[data-renderer-availability="ready"]'),
  ).toBeVisible({
    timeout: 20_000,
  });
  await page.getByPlaceholder("What experience to build?").fill(prompt);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(
    page.getByText("Generation complete. Changes are applied.", {
      exact: true,
    }),
  ).toBeVisible({ timeout: 30_000 });
  const share = page.getByRole("button", { name: "Share Orb", exact: true });
  const dialog = page.getByRole("dialog", { name: "Share Orb" });
  const download = async (name, filename) => {
    const event = page.waitForEvent("download", { timeout: 25_000 });
    await dialog.getByRole("button", { name }).click();
    const file = await event.catch(async (error) => {
      throw new Error(
        await dialog
          .getByRole("alert")
          .textContent({ timeout: 100 })
          .catch(() => error.message),
      );
    });
    assert.match(file.suggestedFilename(), /\.glb$/);
    assert.equal(await file.failure(), null);
    if (evidence) await file.saveAs(join(evidence, filename));
    return inspectGlb(await readFile(await file.path()));
  };
  await share.click();
  await expect(
    dialog.getByRole("button", { name: /^Download your world/ }),
  ).toBeVisible();
  if (evidence)
    await dialog.screenshot({ path: join(evidence, "desktop-share.png") });
  const full = await download(/^Download 3D model/, "full.glb");
  assert.equal(
    full.document.nodes.filter((node) => node.mesh !== undefined).length,
    3,
  );
  assert.equal(full.document.images.length, 1);
  assert.match(JSON.stringify(full.document), /assetquest/i);
  assert(
    full.document.meshes.some(({ primitives }) =>
      primitives.some(({ attributes }) => attributes.COLOR_0 !== undefined),
    ),
  );

  const expectedMatrix = new Matrix4().makeScale(2, 1, 0.5);
  expectedMatrix.setPosition(2, 1, -1);
  const child = new Matrix4().makeRotationFromEuler(
    new Euler(0, Math.PI / 4, 0),
  );
  child.setPosition(1, 0, 0);
  expectedMatrix.multiply(child);
  const expected = new Box3(
    new Vector3(-0.5, -0.5, -0.5),
    new Vector3(0.5, 0.5, 0.5),
  ).applyMatrix4(expectedMatrix);
  const fullBounds = boxBounds(full, "Brass case");
  assert(fullBounds.min.distanceTo(expected.min) < 0.0001);
  assert(fullBounds.max.distanceTo(expected.max) < 0.0001);
  await dialog.getByRole("button", { name: "Close dialog" }).click();

  await page.getByRole("button", { name: "Show objects" }).click();
  await page.getByRole("button", { name: /Brass case/ }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await share.click();
  const selected = await download(/^Download selected model/, "selected.glb");
  assert.equal(
    selected.document.nodes.filter((node) => node.mesh !== undefined).length,
    1,
  );
  assert.equal((selected.document.images ?? []).length, 0);
  const selectedBounds = boxBounds(selected, "Brass case");
  assert(selectedBounds.min.distanceTo(fullBounds.min) < 0.0001);
  assert(selectedBounds.max.distanceTo(fullBounds.max) < 0.0001);
  if (evidence)
    await dialog.screenshot({ path: join(evidence, "mobile-share.png") });
  assert.equal(generateRequests, 1);
  assert.deepEqual(external, []);
  assert.deepEqual(pageErrors, []);
  console.log(
    `Downloaded and checked the 3-object GLB and selected model GLB in ${engine.name()}. No inference calls.`,
  );
} finally {
  await browser.close();
}
