#!/usr/bin/env node
// Real editor/worker/storage acceptance with deterministic provider responses.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { unzipSync, strFromU8 } from "fflate";
import { chromium, expect } from "@playwright/test";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
const url = process.env.TEST_URL ?? "http://localhost:3047";
const output = process.argv[2];
if (!output) throw Error("Provide a new evidence directory.");
await mkdir(output, { recursive: false });
const extrusion = process.env.ORBSIE_MODELING_SHAPE === "extrusion";
const revolutionSector =
  process.env.ORBSIE_MODELING_SHAPE === "revolution-sector";
const revolution =
  revolutionSector || process.env.ORBSIE_MODELING_SHAPE === "revolution";
const mesh = process.env.ORBSIE_MODELING_SHAPE === "mesh";
const tube = process.env.ORBSIE_MODELING_SHAPE === "tube";
const deformation = process.env.ORBSIE_MODELING_SHAPE === "deformation";
const composition = process.env.ORBSIE_MODELING_SHAPE === "composition";
const pathArray = process.env.ORBSIE_MODELING_SHAPE === "path-array";
const radialArray = process.env.ORBSIE_MODELING_SHAPE === "radial-array";
const variation = process.env.ORBSIE_MODELING_SHAPE === "variation";
const procedural = process.env.ORBSIE_PROCEDURAL === "1";
const rejectedEdit =
  mesh ||
  tube ||
  composition ||
  pathArray ||
  radialArray ||
  revolutionSector ||
  procedural ||
  deformation ||
  variation;
const label = radialArray
  ? "Browser instrument ring"
  : pathArray
    ? "Browser route markers"
    : variation
      ? "Browser boulder"
      : deformation
        ? "Browser twisted column"
        : composition
          ? "Browser colonnade"
          : tube
            ? "Browser pipe"
            : mesh
              ? "Browser pyramid"
              : revolution
                ? revolutionSector
                  ? "Browser curved display wall"
                  : "Browser vase"
                : extrusion
                  ? "Browser prism"
                  : "Browser arch";
const recipe = (revision, radius) => {
  if (radialArray)
    return {
      version: 1,
      revision,
      output: "ring",
      nodes: [
        { id: "instrument", kind: "box", size: [0.36, 0.85, 0.6] },
        {
          id: "rim-position",
          kind: "transform",
          input: "instrument",
          position: [2.15, 0.425, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: "ring",
          kind: "radial-array",
          input: "rim-position",
          center: [0, 0, 0],
          axis: "y",
          count: 6,
          sweepDegrees: radius,
          orientation: "fixed",
        },
      ],
    };
  if (pathArray)
    return {
      version: 1,
      revision,
      output: "route",
      nodes: [
        { id: "marker", kind: "box", size: [0.5, 0.9, 0.65] },
        {
          id: "route",
          kind: "path-array",
          input: "marker",
          count: 3,
          path: [
            [-2, 0, 0],
            [0, 0, 1],
            [radius, 0, 1],
          ],
          orientation: "heading",
        },
      ],
    };
  if (variation)
    return {
      version: 1,
      revision,
      output: "boulder",
      nodes: [
        {
          id: "core",
          kind: "cylinder",
          radius: 1,
          depth: 3,
          axis: "y",
          segments: 32,
        },
        {
          id: "boulder",
          kind: "vary",
          input: "core",
          seed: 7,
          amplitude: radius,
        },
      ],
    };
  if (deformation)
    return {
      version: 1,
      revision,
      output: "tapered",
      nodes: [
        { id: "column", kind: "box", size: [1, 3, 2] },
        { id: "twisted", kind: "twist", input: "column", angle: 0.35 },
        {
          id: "tapered",
          kind: "taper",
          input: "twisted",
          bottomScale: 1,
          topScale: radius,
        },
      ],
    };
  if (composition)
    return {
      version: 1,
      revision,
      output: "rows",
      nodes: [
        { id: "column", kind: "box", size: [0.5, 1, 0.5] },
        {
          id: "array",
          kind: "linear-array",
          input: "column",
          count: 3,
          offset: [radius, 0, 0],
        },
        {
          id: "left",
          kind: "transform",
          input: "array",
          position: [-4, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        { id: "right", kind: "mirror", input: "left", normal: [1, 0, 0] },
        { id: "pair", kind: "compose", inputs: ["left", "right"] },
        {
          id: "rows",
          kind: "instances",
          input: "pair",
          transforms: [
            { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
            { position: [0, 0, 2], rotation: [0, 0, 0], scale: [1, 1, 1] },
          ],
        },
      ],
    };
  if (tube)
    return {
      version: 1,
      revision,
      output: "pipe",
      nodes: [
        {
          id: "pipe",
          kind: "tube",
          path: [
            [-2, 0, 0],
            [0, 1, 0],
            [2, 1, 1],
          ],
          radius: radius * 0.12,
          segments: 16,
        },
      ],
    };
  if (mesh)
    return {
      version: 1,
      revision,
      output: "pyramid",
      nodes: [
        {
          id: "pyramid",
          kind: "mesh",
          vertices: [
            [-1, 0, -1],
            [1, 0, -1],
            [0, 0, 1],
            [0, radius, 0],
          ],
          triangles: [
            [0, 1, 2],
            [0, 3, 1],
            [1, 3, 2],
            [2, 3, 0],
          ],
        },
      ],
    };
  return revolution
    ? {
        version: 1,
        revision,
        output: "vase",
        nodes: [
          {
            id: "vase",
            kind: "revolve",
            profile: [
              [revolutionSector ? 0.72 : 0, -1],
              [revolutionSector ? 0.91 : 0.5, -1],
              [revolutionSector ? 1.25 : radius, -0.4],
              [revolutionSector ? 1.25 : radius, 0.3],
              [revolutionSector ? 0.92 : 0.6, 1],
              [revolutionSector ? 0.72 : 0, 1],
            ],
            segments: 32,
            ...(revolutionSector && { sweepDegrees: radius }),
          },
        ],
      }
    : extrusion
      ? {
          version: 1,
          revision,
          output: "prism",
          nodes: [
            {
              id: "prism",
              kind: "extrude",
              profile: [
                [-1.5, -1],
                [1.5, -1],
                [0, 1.5],
              ],
              depth: radius,
            },
          ],
        }
      : {
          version: 1,
          revision,
          output: "arch",
          nodes: [
            { id: "body", kind: "box", size: [4, 3, 1] },
            { id: "hole", kind: "cylinder", radius, depth: 2, axis: "z" },
            {
              id: "placed",
              kind: "transform",
              input: "hole",
              position: [0, -1, 0],
              rotation: [0, 0, 0],
              scale: [1, 1, 1],
            },
            {
              id: "arch",
              kind: "boolean",
              operation: "subtract",
              operands: ["body", "placed"],
            },
          ],
        };
};
const geometry = (revision, radius) => ({
  kind: "generated",
  detail: "refined",
  job: { backend: "browser-manifold", recipe: recipe(revision, radius) },
});
const report = {
  mode: "fixture-provider-real-editor-worker",
  procedural,
  shape: radialArray
    ? "radial-array"
    : pathArray
      ? "path-array"
      : variation
        ? "variation"
        : deformation
          ? "deformation"
          : composition
            ? "composition"
            : tube
              ? "tube"
              : mesh
                ? "mesh"
                : revolution
                  ? revolutionSector
                    ? "revolution-sector"
                    : "revolution"
                  : extrusion
                    ? "extrusion"
                    : "arch",
  requests: 0,
  pageErrors: [],
  blocked: [],
  checks: {},
};
const browser = await chromium.launch({
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
let page;
let exportServer;
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: "reduce",
  });
  await context.route("**/*", async (route) => {
    const target = new URL(route.request().url());
    if (
      target.origin !== new URL(url).origin &&
      /^https?:$/.test(target.protocol)
    ) {
      report.blocked.push(target.href);
      return route.abort();
    }
    return route.fallback();
  });
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } }),
  );
  await context.route("**/api/generate", async (route) => {
    report.requests++;
    const request = route.request().postDataJSON();
    assert.equal(request.localModeling, false);
    assert.equal(request.browserModeling, true);
    const initial = report.requests === 1;
    const invalidMeshEdit = rejectedEdit && report.requests === 3;
    let dimension = initial ? (variation ? 0.3 : 1.25) : variation ? 0.45 : 1.6;
    if (radialArray) dimension = invalidMeshEdit ? 2 : initial ? 150 : 240;
    if (revolutionSector)
      dimension = invalidMeshEdit ? 361 : initial ? 90 : 210;
    const nextGeometry = geometry(
      initial ? 0 : invalidMeshEdit ? 2 : 1,
      dimension,
    );
    if (invalidMeshEdit && deformation)
      nextGeometry.job.recipe.nodes.find(
        (node) => node.id === "tapered",
      ).topScale = 0;
    if (invalidMeshEdit && variation)
      nextGeometry.job.recipe.nodes.find(
        (node) => node.id === "boulder",
      ).amplitude = 0;
    if (invalidMeshEdit && composition)
      nextGeometry.job.recipe.nodes.find((node) => node.id === "array").offset =
        [0.1, 0, 0];
    if (invalidMeshEdit && pathArray)
      nextGeometry.job.recipe.nodes[1].path = [
        [0, 0, 0],
        [0.3, 0, 0],
      ];
    if (invalidMeshEdit && tube) {
      nextGeometry.job.recipe.nodes[0].path = [
        [-1, 0, 0],
        [0, 0, 0],
        [-0.5, 0, 0],
      ];
    }
    if (invalidMeshEdit && mesh) {
      nextGeometry.job.recipe.nodes[0].triangles =
        nextGeometry.job.recipe.nodes[0].triangles.map(([a, b, c]) => [
          a,
          c,
          b,
        ]);
    }
    if (procedural) {
      const emitted = nextGeometry.job.recipe;
      nextGeometry.job = {
        backend: "browser-procedural",
        source: {
          version: 1,
          language: "quickjs",
          seed: 73,
          code: invalidMeshEdit
            ? '({version:1,revision:2,output:"missing",nodes:[]})'
            : `(()=>{const recipe=${JSON.stringify(emitted)}; if(orb.seed!==73)throw Error("Wrong seed"); recipe.nodes=recipe.nodes.map(node=>({...node})); return recipe;})()`,
        },
      };
    }
    const commands = [
      ...(initial
        ? [
            {
              type: "reserve_entity",
              entity: {
                id: "arch",
                label,
                position: mesh ? [0, 0, 0] : [0, 1.5, 0],
                scale: [1, 1, 1],
                color: "#E4C79B",
                stage: "seed",
              },
            },
          ]
        : []),
      (pathArray || radialArray || revolutionSector) && !initial
        ? {
            type: "patch_model_recipe",
            id: "arch",
            expectedRevision: invalidMeshEdit ? 1 : 0,
            ...(radialArray
              ? {
                  parameters: [
                    { id: "ring", path: "sweepDegrees", value: dimension },
                    ...(invalidMeshEdit
                      ? []
                      : [{ id: "ring", path: "count", value: 8 }]),
                  ],
                }
              : { replacements: [nextGeometry.job.recipe.nodes.at(-1)] }),
          }
        : {
            type: "set_geometry",
            id: "arch",
            geometry: nextGeometry,
          },
      {
        type: "commit_revision",
        message: initial ? `${label} created.` : `${label} edited.`,
      },
    ];
    await route.fulfill({
      contentType: "application/x-ndjson",
      body: commands.map((c) => JSON.stringify(c)).join("\n") + "\n",
    });
  });
  await context.addInitScript(() => {
    const errors = [];
    window.__orbsieFixtureErrors = errors;
    new MutationObserver(() => {
      const message = document
        .querySelector(".toast.error")
        ?.textContent?.trim();
      if (message && errors.length < 8 && errors.at(-1) !== message)
        errors.push(message.slice(0, 1000));
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  if (procedural)
    await context.addInitScript(() => {
      const OriginalWorker = window.Worker;
      window.__proceduralWorkerStarts = 0;
      window.Worker = class extends OriginalWorker {
        constructor(...args) {
          super(...args);
          if (String(args[0]).includes("procedural-worker.js"))
            window.__proceduralWorkerStarts++;
        }
      };
    });
  page = await context.newPage();
  page.on("pageerror", (e) => report.pageErrors.push(e.message));
  page.setDefaultTimeout(30000);
  const entry = new URL(url);
  entry.hash = `builder=${encodeURIComponent(JSON.stringify({ url: "http://127.0.0.1:9999", token: "a".repeat(43) }))}`;
  await page.goto(entry.href);
  await expect(page.locator("canvas")).toBeVisible();
  await page
    .getByPlaceholder("What experience to build?")
    .fill(
      radialArray
        ? "Place six matching instruments around a curved observatory rim"
        : pathArray
          ? "Place reusable markers along a bent route"
          : deformation
            ? "Build a twisted column with a flared top"
            : composition
              ? "Build two rows of mirrored columns using arrays and instances"
              : tube
                ? "Build a bent capped pipe along a 3D path"
                : mesh
                  ? "Build an original pyramid from a custom triangle mesh"
                  : revolution
                    ? revolutionSector
                      ? "Build a curved display wall with a quarter-turn cutaway"
                      : "Build a new vase by revolving a profile"
                    : extrusion
                      ? "Build a triangular prism from an outline"
                      : "Build a new stone arch",
    );
  const createStarted = performance.now();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const saved = async (revision) => {
    let project;
    await expect
      .poll(
        async () => {
          project = (await storageSnapshot(page)).project;
          return project?.entities.find((e) => e.id === "arch")?.geometry?.job
            ?.recipe?.revision;
        },
        { timeout: 45000 },
      )
      .toBe(revision);
    return project;
  };
  const first = await saved(0);
  report.checks.firstCommittedMs = Math.round(
    performance.now() - createStarted,
  );
  assert.equal(first.entities[0].geometry.model.source, "browser-manifold");
  assert.equal(first.entities[0].stage, "ready");
  await expect(page.getByText(/This model could not be loaded/)).toHaveCount(0);
  await page.waitForTimeout(1500); // Allow the bounded formation transition to settle for visual inspection.
  await page.screenshot({ path: `${output}/created.png` });
  await page.getByRole("button", { name: "Show objects", exact: true }).click();
  await page.getByRole("button", { name: label }).click();
  await page
    .locator("#prompt")
    .fill(
      radialArray
        ? "Spread eight of the same instruments across a wider arc"
        : pathArray
          ? "Extend the route while keeping the same markers"
          : deformation
            ? "Widen the top taper without changing the twist"
            : variation
              ? "Make the boulder more lumpy"
              : composition
                ? "Increase the spacing between columns"
                : tube
                  ? "Make the pipe thicker without changing its path"
                  : mesh
                    ? "Make the pyramid taller"
                    : revolution
                      ? revolutionSector
                        ? "Extend the wall to 210 degrees and keep its cross section"
                        : "Make the vase wider"
                      : extrusion
                        ? "Make the extrusion deeper"
                        : "Make the opening wider",
    );
  const editStarted = performance.now();
  await page.getByRole("button", { name: "Change this", exact: true }).click();
  const edited = await saved(1);
  report.checks.followUpCommittedMs = Math.round(
    performance.now() - editStarted,
  );
  assert.equal(edited.entities.length, 1);
  assert.equal(edited.entities[0].id, first.entities[0].id);
  assert.notEqual(
    edited.entities[0].geometry.model.sha256,
    first.entities[0].geometry.model.sha256,
  );
  report.checks.targetedEdit = {
    before: first.entities[0].geometry.model.sha256,
    after: edited.entities[0].geometry.model.sha256,
  };
  if (procedural) {
    const a = first.entities[0].geometry.job;
    const b = edited.entities[0].geometry.job;
    assert.equal(a.backend, "browser-manifold");
    assert.equal(b.backend, "browser-manifold");
    assert.equal(a.authoring.source.language, "quickjs");
    assert.equal(a.authoring.source.seed, 73);
    assert.match(a.authoring.sourceHash, /^[a-f0-9]{64}$/);
    assert.match(b.authoring.sourceHash, /^[a-f0-9]{64}$/);
    for (const job of [a, b]) {
      const source = job.authoring.source;
      const canonical = {
        version: 1,
        language: "quickjs",
        code: source.code,
        seed: source.seed,
      };
      assert.equal(
        job.authoring.sourceHash,
        createHash("sha256").update(JSON.stringify(canonical)).digest("hex"),
        "Source hash must match independently canonicalized retained source",
      );
    }
    assert.notEqual(a.authoring.sourceHash, b.authoring.sourceHash);
    assert.notEqual(a.authoring.source.code, b.authoring.source.code);
    report.checks.editableProceduralSource = true;
  }
  if (mesh) {
    const before = first.entities[0].geometry.model.bounds;
    const after = edited.entities[0].geometry.model.bounds;
    assert(
      after.max[1] > before.max[1],
      "The vertex edit must increase actual mesh height",
    );
    assert.equal(after.min[1], before.min[1]);
    assert.deepEqual(
      [after.min[0], after.max[0], after.min[2], after.max[2]],
      [before.min[0], before.max[0], before.min[2], before.max[2]],
    );
    report.checks.customMeshBounds = true;
  }
  if (deformation) {
    const a = first.entities[0].geometry,
      b = edited.entities[0].geometry;
    assert.deepEqual(
      a.job.recipe.nodes.slice(0, 2),
      b.job.recipe.nodes.slice(0, 2),
    );
    assert.equal(b.job.recipe.nodes[2].topScale, 1.6);
    assert.equal(a.job.recipe.nodes[2].topScale, 1.25);
    for (const bounds of [a.model.bounds, b.model.bounds]) {
      assert(Math.abs(bounds.min[1] + 1.5) < 1e-5);
      assert(Math.abs(bounds.max[1] - 1.5) < 1e-5);
    }
    assert(b.model.bounds.max[0] > a.model.bounds.max[0]);
    report.checks.twistPreservedAndTaperWidened = true;
  }
  if (variation) {
    const a = first.entities[0].geometry,
      b = edited.entities[0].geometry;
    assert.deepEqual(
      a.job.recipe.nodes.slice(0, 1),
      b.job.recipe.nodes.slice(0, 1),
    );
    assert.equal(a.job.recipe.nodes[1].seed, 7);
    assert.equal(b.job.recipe.nodes[1].seed, 7);
    assert.equal(b.job.recipe.nodes[1].amplitude, 0.45);
    assert.equal(a.job.recipe.nodes[1].amplitude, 0.3);
    for (const bounds of [a.model.bounds, b.model.bounds]) {
      assert(Math.abs(bounds.min[1] + 1.5) < 1e-5);
      assert(Math.abs(bounds.max[1] - 1.5) < 1e-5);
    }
    assert.notDeepEqual(b.model.bounds, a.model.bounds);
    report.checks.variationProfileChanged = true;
  }
  if (composition) {
    const a = first.entities[0].geometry,
      b = edited.entities[0].geometry;
    assert.deepEqual(b.model.bounds, a.model.bounds);
    assert.deepEqual(
      a.job.recipe.nodes.filter((node) => node.id !== "array"),
      b.job.recipe.nodes.filter((node) => node.id !== "array"),
    );
    assert(
      b.job.recipe.nodes.find((node) => node.id === "array").offset[0] >
        a.job.recipe.nodes.find((node) => node.id === "array").offset[0],
    );
    report.checks.compositionSpacingEdit = true;
  }
  if (pathArray) {
    const before = first.entities[0].geometry;
    const after = edited.entities[0].geometry;
    assert.deepEqual(after.job.recipe.nodes[0], before.job.recipe.nodes[0]);
    assert.deepEqual(
      after.job.recipe.nodes[1].path.slice(0, 2),
      before.job.recipe.nodes[1].path.slice(0, 2),
    );
    assert(after.model.bounds.max[0] > before.model.bounds.max[0]);
    report.checks.routeEditedWithoutChangingSourcePart = true;
  }
  if (radialArray) {
    const before = first.entities[0].geometry;
    const after = edited.entities[0].geometry;
    assert.deepEqual(
      after.job.recipe.nodes.slice(0, 2),
      before.job.recipe.nodes.slice(0, 2),
    );
    assert.deepEqual(after.job.recipe.nodes[2], {
      ...before.job.recipe.nodes[2],
      sweepDegrees: 240,
      count: 8,
    });
    assert(after.model.bounds.max[2] - before.model.bounds.max[2] > 1);
    report.checks.arcEditedWithoutChangingSourcePart = true;
  }
  if (tube) {
    const a = first.entities[0].geometry,
      b = edited.entities[0].geometry;
    assert.deepEqual(a.job.recipe.nodes[0].path, b.job.recipe.nodes[0].path);
    assert(b.job.recipe.nodes[0].radius > a.job.recipe.nodes[0].radius);
    assert(
      b.model.bounds.max[1] - b.model.bounds.min[1] >
        a.model.bounds.max[1] - a.model.bounds.min[1],
    );
    report.checks.tubeRadiusEdit = true;
  }
  if (revolution) {
    const before = first.entities[0].geometry.model.bounds;
    const after = edited.entities[0].geometry.model.bounds;
    assert(
      Math.abs(after.min[1] + 1) < 1e-5 && Math.abs(after.max[1] - 1) < 1e-5,
      "Revolution must preserve explicit Y heights",
    );
    assert(
      after.max[0] - after.min[0] > before.max[0] - before.min[0],
      "The radius edit must widen the actual mesh",
    );
    if (revolutionSector) {
      const original = first.entities[0].geometry.job.recipe.nodes[0];
      assert.equal(original.sweepDegrees, 90);
      assert.deepEqual(edited.entities[0].geometry.job.recipe.nodes[0], {
        ...original,
        sweepDegrees: 210,
      });
      assert(after.min[0] < before.min[0] - 0.4);
      report.checks.revolutionSweepEditedWithoutChangingProfile = true;
    } else {
      assert(
        Math.abs(after.max[0] - after.max[2]) < 1e-5,
        "Revolution radial axes must be X/Z",
      );
    }
    report.checks.yUpRevolutionBounds = true;
  }
  await page.waitForTimeout(1500); // Allow the bounded formation transition to settle for visual inspection.
  await page.screenshot({ path: `${output}/edited.png` });
  await page
    .getByRole("button", { name: "Undo last change", exact: true })
    .click();
  const undone = await saved(0);
  assert.deepEqual(undone.entities, first.entities);
  await page
    .getByRole("button", { name: "Redo last change", exact: true })
    .click();
  const redone = await saved(1);
  assert.deepEqual(redone.entities, edited.entities);
  report.checks.exactGeometryUndoRedo = true;
  if (rejectedEdit) {
    await page
      .locator("#prompt")
      .fill(
        radialArray
          ? "Fit all eight instruments into a two-degree arc"
          : pathArray
            ? "Fit the three marker copies in thirty centimeters"
            : deformation
              ? "Collapse the top taper to zero"
              : variation
                ? "Try an invalid variation"
                : procedural
                  ? "Try an invalid procedural recipe"
                  : composition
                    ? "Make the column copies overlap"
                    : tube
                      ? "Try an invalid reversing tube path"
                      : revolutionSector
                        ? "Extend the wall beyond a full turn"
                        : "Try an invalid inverted mesh revision",
      );
    await page
      .getByRole("button", { name: "Change this", exact: true })
      .click();
    await expect(page.locator(".toast.error")).toBeVisible({ timeout: 45000 });
    const afterFailure = (await storageSnapshot(page)).project;
    assert.deepEqual(afterFailure.entities, edited.entities);
    report.checks[
      radialArray
        ? "overlappingRadialCopiesPreserveFinishedObject"
        : pathArray
          ? "overlappingPathCopiesPreserveFinishedObject"
          : deformation
            ? "invalidTaperPreservesFinishedObject"
            : variation
              ? "invalidVariationPreservesFinishedObject"
              : procedural
                ? "invalidProceduralSourcePreservesFinishedObject"
                : composition
                  ? "invalidCompositionPreservesFinishedObject"
                  : tube
                    ? "invalidTubePreservesFinishedObject"
                    : revolutionSector
                      ? "invalidSweepPreservesFinishedObject"
                      : "invalidMeshPreservesFinishedObject"
    ] = true;
    await page.screenshot({ path: `${output}/invalid-edit.png` });
  }
  const session = new URL(page.url()).searchParams.get("session");
  assert(session, "The saved world must have a session URL");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Show objects", exact: true }),
  ).toBeVisible();
  await expect(page.locator("canvas")).toBeVisible();
  const reopened = await saved(1);
  assert.equal(new URL(page.url()).searchParams.get("session"), session);
  assert.deepEqual(reopened.entities, edited.entities);
  await page.waitForTimeout(1500); // Allow the bounded formation transition to settle for visual inspection.
  await page.screenshot({ path: `${output}/reloaded.png` });
  if (procedural) {
    assert.equal(
      await page.evaluate(() => window.__proceduralWorkerStarts),
      0,
      "Reload must use cached geometry without executing source",
    );
    report.checks.reloadWithoutInterpreter = true;
  }
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Download your world/ }).click();
  const download = await downloading;
  await download.saveAs(`${output}/world.zip`);
  const files = unzipSync(
    new Uint8Array(await readFile(`${output}/world.zip`)),
  );
  const exported = JSON.parse(strFromU8(files["project.json"]));
  if (procedural) {
    assert(
      !Object.keys(files).some((name) =>
        /quickjs|procedural-worker|emscripten-module/.test(name),
      ),
      "Standalone must not contain the authoring interpreter",
    );
    report.checks.noExportedInterpreter = true;
  }
  assert.deepEqual(
    exported.entities,
    JSON.parse(JSON.stringify(reopened.entities)),
  );
  const modelHash = reopened.entities[0].geometry.model.sha256;
  const baked = files[`models/generated/${modelHash}.glb`];
  assert(baked, "Export must include the generated mesh");
  assert.equal(createHash("sha256").update(baked).digest("hex"), modelHash);
  assert(
    files["runtime.js"] && files["index.html"],
    "Export must include the player",
  );
  if (composition || pathArray || radialArray) {
    const header = new DataView(
      baked.buffer,
      baked.byteOffset,
      baked.byteLength,
    );
    assert.equal(header.getUint32(16, true), 0x4e4f534a);
    const gltf = JSON.parse(
      new TextDecoder().decode(
        baked.subarray(20, 20 + header.getUint32(12, true)),
      ),
    );
    assert.equal(gltf.meshes.length, 1, "Composition exports one baked mesh");
    assert.equal(
      gltf.nodes.filter((node) => node.mesh !== undefined).length,
      1,
    );
    assert.equal(gltf.meshes[0].primitives.length, 1);
    const primitive = gltf.meshes[0].primitives[0];
    const copies = radialArray ? 8 : pathArray ? 3 : 12;
    assert.equal(
      gltf.accessors[primitive.indices].count,
      copies * 12 * 3,
      "All disjoint boxes must survive export",
    );
    report.checks.bakedCompositionCopies = copies;
  }
  report.checks.bakedExport = true;
  const served = new Set();
  exportServer = createServer((request, response) => {
    const name =
      new URL(request.url, "http://localhost").pathname.slice(1) ||
      "index.html";
    const content = files[name];
    if (!content) {
      response.writeHead(404).end();
      return;
    }
    served.add(name);
    const extension = name.split(".").pop();
    const types = {
      html: "text/html",
      js: "text/javascript",
      css: "text/css",
      json: "application/json",
      wasm: "application/wasm",
      glb: "model/gltf-binary",
      png: "image/png",
    };
    response.writeHead(200, {
      "Content-Type": types[extension] || "application/octet-stream",
    });
    response.end(content);
  });
  await new Promise((resolve) => exportServer.listen(0, "127.0.0.1", resolve));
  const exportOrigin = `http://127.0.0.1:${exportServer.address().port}`;
  const standalone = await browser.newContext();
  await standalone.route("**/*", (route) => {
    if (new URL(route.request().url()).origin !== exportOrigin) {
      report.blocked.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  const player = await standalone.newPage();
  player.on("pageerror", (error) => report.pageErrors.push(error.message));
  const playerStarted = performance.now();
  await player.goto(exportOrigin);
  await expect(player.locator('main[data-ready="true"]')).toBeVisible({
    timeout: 30_000,
  });
  report.checks.standaloneReadyMs = Math.round(
    performance.now() - playerStarted,
  );
  await expect
    .poll(() => served.has(`models/generated/${modelHash}.glb`))
    .toBe(true);
  // The player-ready marker precedes asset decoding and the bounded formation.
  // Capture after that transition, then inspect the rendered artifact separately.
  await player.waitForTimeout(2000);
  await expect(
    player.getByText(/could not be loaded|could not open/i),
  ).toHaveCount(0);
  await player.screenshot({ path: `${output}/standalone.png` });
  await standalone.close();
  report.checks.standaloneRendering = true;
  assert.equal(report.requests, rejectedEdit ? 3 : 2);
  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.blocked, []);
  report.checks.reload = true;
  report.status = "passed";
} catch (error) {
  report.status = "failed";
  report.error = String(error);
  if (page) {
    report.transientErrors = await page
      .evaluate(() => window.__orbsieFixtureErrors ?? [])
      .catch(() => []);
    const snapshot = await storageSnapshot(page).catch(() => null);
    report.savedState = snapshot?.project
      ? {
          revision: snapshot.project.revision,
          entities: snapshot.project.entities.map((e) => ({
            id: e.id,
            stage: e.stage,
            recipeRevision: e.geometry?.job?.recipe?.revision,
          })),
        }
      : null;
    report.visibleText = await page
      .locator("body")
      .innerText()
      .catch(() => "unavailable");
    await page
      .screenshot({ path: `${output}/failure.png` })
      .catch(() => undefined);
  }
  throw error;
} finally {
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
  if (exportServer) await new Promise((resolve) => exportServer.close(resolve));
}
