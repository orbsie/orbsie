#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const origin = new URL(process.env.TEST_URL ?? "http://localhost:3147").origin;
const screenshots = process.env.ORBSIE_ASSEMBLY_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const prompts = [
  "Build a bored sleeve and pin for this assembly fixture",
  "Move the pin 0.32 meters along its local x axis",
  "Check for contact and center the pin again",
  "Verify the clearance of the centered pin",
];
const commit = (message) => ({ type: "commit_revision", message });
const group = (id, transform) => ({
  type: "create_group",
  group: { id, label: id, position: [0, 0, 0], ...transform },
});
const solid = (id, parentId, nodes) => [
  {
    type: "reserve_entity",
    entity: { id, label: id, parentId, position: [0, 0, 0], stage: "seed" },
  },
  {
    type: "set_geometry",
    id,
    geometry: {
      kind: "generated",
      detail: "refined",
      job: {
        backend: "browser-manifold",
        recipe: { version: 1, revision: 0, nodes, output: nodes.at(-1).id },
      },
    },
  },
];
const cylinder = (id, radius, depth) => ({
  id,
  kind: "cylinder",
  radius,
  depth,
  axis: "y",
  segments: 32,
});
const responses = [
  [
    group("assembly", { position: [4, 2, -3], rotation: [0, 0.3, 0.18] }),
    group("carriage", { parentId: "assembly" }),
    ...solid("sleeve", "assembly", [
      cylinder("outer", 1, 1),
      cylinder("bore", 0.65, 1.5),
      {
        id: "sleeve",
        kind: "boolean",
        operation: "subtract",
        operands: ["outer", "bore"],
      },
      {
        id: "brass",
        kind: "material",
        input: "sleeve",
        color: "#caa04b",
        metalness: 0.6,
      },
    ]),
    ...solid("pin", "carriage", [cylinder("pin", 0.45, 1.4)]),
    commit("Assembled the sleeve and pin."),
  ],
  [
    { type: "set_group_transform", id: "carriage", position: [0.32, 0, 0] },
    commit("Shifted the carriage."),
  ],
  [
    { type: "set_group_transform", id: "carriage", position: [0, 0, 0] },
    commit("Centered the carriage."),
  ],
  [commit("Fit fixture complete.")],
];

const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 850 },
    serviceWorkers: "block",
  });
  const requests = [];
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.fallback()
      : route.abort(),
  );
  await context.route("**/api/config", (route) =>
    route.fulfill({ json: { groundedAuthoringProgress: true } }),
  );
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 25, limit: 25 } }),
  );
  await context.route("**/api/generate", (route) => {
    const request = route.request().postDataJSON();
    requests.push(request);
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: responses[prompts.indexOf(request.prompt)]
        .map((command) => JSON.stringify(command) + "\n")
        .join(""),
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await expect(
    page.getByRole("button", { name: "Free · 100% left", exact: true }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    page.locator('[data-renderer-availability="ready"]'),
  ).toBeVisible({ timeout: 20_000 });
  for (const [index, prompt] of prompts.entries()) {
    await page.locator("#prompt").fill(prompt);
    await page
      .getByRole("button", {
        name: index === 0 ? "Create" : /^(?:Change this|Send)$/,
        exact: true,
      })
      .click();
    await expect(
      page.getByText(responses[index].at(-1).message, { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    if (screenshots && index < 3)
      await page.screenshot({
        path: join(
          screenshots,
          `assembly-${["initial", "shifted", "restored"][index]}.png`,
        ),
      });
  }
  assert.equal(requests.length, prompts.length);
  assert(requests.every(({ provider }) => provider === "free"));
  assert.equal(requests[0].assemblyFit, undefined);
  const results = requests.slice(1).map(({ assemblyFit, project }) => {
    assert(assemblyFit, "The follow-up lacked fit evidence");
    assert.equal(assemblyFit.projectId, project.id);
    assert.equal(assemblyFit.revision, project.revision);
    assert.equal(assemblyFit.basis, "resting-baked-solids");
    assert.equal(assemblyFit.candidatePairCount, 1);
    assert.equal(assemblyFit.pairs.length, 1);
    const { parts, result } = assemblyFit.pairs[0];
    assert.deepEqual(parts.map(({ entityId }) => entityId).sort(), [
      "pin",
      "sleeve",
    ]);
    for (const { entityId, sha256 } of parts) {
      assert.equal(
        sha256,
        project.entities.find(({ id }) => id === entityId).geometry.model
          .sha256,
      );
    }
    return {
      revision: assemblyFit.revision,
      parts: Object.fromEntries(
        parts.map(({ entityId, ...witness }) => [entityId, witness]),
      ),
      result,
    };
  });
  const [initial, shifted, restored] = results;
  assert.deepEqual(initial.parts, restored.parts);
  assert.deepEqual(initial.parts.sleeve, shifted.parts.sleeve);
  assert.equal(initial.parts.pin.sha256, shifted.parts.pin.sha256);
  const originalMatrix = initial.parts.pin.worldMatrix;
  const shiftedMatrix = shifted.parts.pin.worldMatrix;
  assert.deepEqual(originalMatrix.slice(0, 12), shiftedMatrix.slice(0, 12));
  for (let axis = 0; axis < 3; axis++) {
    const expectedTranslation =
      originalMatrix[12 + axis] + 0.32 * originalMatrix[axis];
    assert(Math.abs(shiftedMatrix[12 + axis] - expectedTranslation) < 1e-6);
  }
  assert(
    results[0].revision < results[1].revision &&
      results[1].revision < results[2].revision,
  );
  for (const { result } of [results[0], results[2]]) {
    assert.equal(result.status, "separated", JSON.stringify(result));
    assert(result.gapMeters > 0.19 && result.gapMeters < 0.21);
  }
  assert.equal(
    results[1].result.status,
    "penetrating",
    JSON.stringify(results[1].result),
  );
  assert(results[1].result.overlapVolumeCubicMeters > 0.01);
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify(
      {
        origin,
        prompts,
        projectId: requests[1].project.id,
        results,
        providerCalls: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
