#!/usr/bin/env node
// Deterministic browser review-loop fixture. It uses the real editor, renderer,
// canvas capture, IndexedDB save path, and synthetic review replies only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";

const base = process.env.TEST_URL ?? "http://localhost:3047";
const origin = new URL(base).origin;
const output = process.argv[2];
if (!output || process.argv.length !== 3)
  throw Error(
    "Usage: node scripts/verify-authoring-review-loop.mjs NEW_EVIDENCE_DIRECTORY",
  );
await mkdir(output, { recursive: false });

const clientRunId = "11111111-1111-4111-8111-111111111111";
const authoringRunId = "22222222-2222-4222-8222-222222222222";
const resumedAuthoringRunId = "33333333-3333-4333-8333-333333333333";
const followUpRunId = "44444444-4444-4444-8444-444444444444";
const openingEditPrompt = "Widen only the opening in the lantern body";
const openingPatch = {
  type: "patch_model_recipe",
  id: "lantern",
  expectedRevision: 1,
  replacements: [
    {
      id: "hole",
      kind: "cylinder",
      radius: 1.45,
      depth: 2,
      axis: "z",
      segments: 32,
    },
  ],
};

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .flatMap((key) =>
          value[key] === undefined ? [] : [[key, canonicalize(value[key])]],
        ),
    );
  }
  return value;
}

function entityProjection(entity) {
  let geometry = entity.geometry;
  if (geometry?.kind === "generated") {
    const { model: _bakedModel, ...recipeGeometry } = geometry;
    geometry = recipeGeometry;
  }
  return {
    id: entity.id,
    label: entity.label,
    position: entity.position,
    scale: entity.scale,
    ...(entity.rotation === undefined ? {} : { rotation: entity.rotation }),
    ...(entity.parentId === undefined ? {} : { parentId: entity.parentId }),
    color: entity.color,
    ...(geometry === undefined ? {} : { geometry }),
    ...(entity.behavior === undefined ? {} : { behavior: entity.behavior }),
    ...(entity.assetPolicy === undefined
      ? {}
      : { assetPolicy: entity.assetPolicy }),
    stage: entity.stage,
  };
}

function bindingProjection(project) {
  return {
    domainVersion: 1,
    version: project.version,
    id: project.id,
    title: project.title,
    seed: project.seed,
    revision: project.revision,
    entities: project.entities.map(entityProjection),
    groups: (project.groups ?? []).map((group) => ({
      id: group.id,
      label: group.label,
      position: group.position,
      ...(group.rotation === undefined ? {} : { rotation: group.rotation }),
      scale: group.scale,
      ...(group.parentId === undefined ? {} : { parentId: group.parentId }),
    })),
    environment: project.environment,
    ...(project.game === undefined ? {} : { game: project.game }),
  };
}

function sceneDigest(project) {
  const bytes = JSON.stringify(canonicalize(bindingProjection(project)));
  return createHash("sha256").update(bytes).digest("hex");
}

function imageDigest(dataUrl) {
  const separator = dataUrl.indexOf(",");
  assert(separator > 0, "review capture must be a data URL");
  return createHash("sha256")
    .update(Buffer.from(dataUrl.slice(separator + 1), "base64"))
    .digest("hex");
}

function assertObjectInspection({ body }, expectedWidth) {
  const { project, structuralObservations } = body;
  const entity = project.entities.find(({ id }) => id === "lantern");
  assert.equal(entity?.stage, "ready");
  assert.equal(entity.geometry.kind, "generated");
  assert.equal(entity.geometry.job.backend, "browser-manifold");
  assert.equal(entity.geometry.model?.source, "browser-manifold");

  const inspection = structuralObservations.objectInspection;
  assert(
    inspection,
    `missing baked object inspection for revision ${project.revision}`,
  );
  assert.equal(inspection.projectId, project.id);
  assert.equal(inspection.revision, project.revision);
  if (body.reviewImage)
    assert.equal(inspection.revision, structuralObservations.renderedRevision);
  else
    assert.equal(structuralObservations.objectInspectionSource, "baked-mesh");
  assert.equal(inspection.basis, "baked-model-local");
  assert.equal(inspection.candidateCount, 1);
  assert.equal(inspection.objects.length, 1);
  const [object] = inspection.objects;
  assert.equal(object.entityId, entity.id);
  assert.match(object.sha256, /^[a-f0-9]{64}$/);
  assert.equal(object.sha256, entity.geometry.model.sha256);
  assert.deepEqual(object.dimensionsMeters, [expectedWidth, 3, 1]);
  assert(Number.isInteger(object.connectedComponents));
  assert(object.connectedComponents >= 1);
  assert(object.triangleCount >= object.connectedComponents);
  assert.deepEqual(Object.keys(object.silhouette).sort(), [
    "front",
    "right",
    "top",
  ]);
  for (const mask of Object.values(object.silhouette)) {
    assert.match(mask, /^[a-f0-9]{16}$/);
    assert.notEqual(mask, "0000000000000000");
  }
  return inspection;
}

async function assertSavedObjectVersion(page, expected) {
  const { project } = await storageSnapshot(page);
  assert.equal(project.id, expected.id);
  assert.equal(project.revision, expected.revision);
  assert.deepEqual(canonicalize(project.entities), expected.entities);
  assert.deepEqual(project.environment, expected.environment);
  return project;
}

async function waitForRenderedObjectVersion(page, renderer, project) {
  await page.waitForFunction(
    ({ renderer, projectId, revision }) => {
      const frame = window.__orbsieSceneReviewFixture?.[renderer]?.read?.();
      return (
        frame?.projectId === projectId &&
        frame.revision === revision &&
        frame.renderedRevision === revision &&
        frame.transitionSettled &&
        frame.readyAssetIds.includes("lantern")
      );
    },
    { renderer, projectId: project.id, revision: project.revision },
    { timeout: 15_000 },
  );
}

function lanternGeometry(revision, width, radius) {
  return {
    kind: "generated",
    detail: "refined",
    collision: "none",
    job: {
      backend: "browser-manifold",
      recipe: {
        version: 1,
        revision,
        output: "arch",
        nodes: [
          { id: "body", kind: "box", size: [width, 3, 1] },
          {
            id: "hole",
            kind: "cylinder",
            radius,
            depth: 2,
            axis: "z",
            segments: 32,
          },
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
      },
    },
  };
}

function initialStream(inspectObject) {
  return [
    {
      type: "reserve_entity",
      entity: {
        id: "lantern",
        label: "Lantern",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#e4c79b",
        stage: "seed",
      },
    },
    {
      type: "set_geometry",
      id: "lantern",
      geometry: inspectObject
        ? lanternGeometry(0, 4, 0.8)
        : { kind: "platform", detail: "refined", tint: "#e4c79b" },
    },
    ...(inspectObject
      ? [
          {
            type: "reserve_entity",
            entity: {
              id: "stand",
              label: "Stand",
              position: [3, 0, 0],
              scale: [1, 1, 1],
              color: "#918676",
              stage: "seed",
            },
          },
          {
            type: "set_geometry",
            id: "stand",
            geometry: { kind: "platform", detail: "refined", tint: "#918676" },
          },
        ]
      : []),
    { type: "commit_revision", message: "Applied." },
  ];
}

function streamBody(inspectObject) {
  return `${initialStream(inspectObject)
    .map((command) => JSON.stringify(command))
    .join("\n")}\n`;
}

async function editLanternOpening(
  page,
  before,
  requests,
  expectedRevision = openingPatch.expectedRevision,
) {
  const lantern = before.entities.find(({ id }) => id === "lantern");
  const recipe = lantern.geometry.job.recipe;
  const [replacement] = openingPatch.replacements;
  assert.equal(recipe.revision, expectedRevision);
  assert.notEqual(
    recipe.nodes.find(({ id }) => id === replacement.id).radius,
    replacement.radius,
  );

  await page.getByRole("button", { name: "Show objects", exact: true }).click();
  await page
    .locator(".object-list")
    .getByRole("button", { name: /^Lantern\b/ })
    .click();
  await page.locator("#prompt").fill(openingEditPrompt);
  await page.getByRole("button", { name: /^(?:Change this|Send)$/ }).click();

  let after;
  await expect
    .poll(
      async () => {
        after = (await storageSnapshot(page)).project;
        const entity = after?.entities.find(({ id }) => id === lantern.id);
        return entity?.geometry?.job?.recipe?.revision;
      },
      { timeout: 15_000 },
    )
    .toBe(recipe.revision + 1);
  await expect(page.locator(".authoring-activity-latest p")).toHaveText(
    "Scene structure verified. Changes are applied.",
    { timeout: 15_000 },
  );
  assert.equal(requests.at(-1).kind, "follow-up-review");
  const request = requests.at(-2);
  assert.equal(request.kind, "follow-up");
  const { body } = request;
  assert.equal(body.selected, lantern.id);
  assert.equal(body.browserModeling, true);
  assert.equal(body.authoringReview, true);
  assert.equal(body.project.revision, before.revision);
  const sentLantern = body.project.entities.find(({ id }) => id === lantern.id);
  assert.deepEqual(sentLantern.geometry.job.recipe, recipe);
  assert.equal(
    sentLantern.geometry.model.sha256,
    lantern.geometry.model.sha256,
  );

  const edited = after.entities.find(({ id }) => id === lantern.id);
  const updatedRecipe = edited.geometry.job.recipe;
  assert.equal(updatedRecipe.output, recipe.output);
  assert.deepEqual(
    updatedRecipe.nodes,
    recipe.nodes.map((node) =>
      node.id === replacement.id ? replacement : node,
    ),
  );
  const unrelated = before.entities.filter(({ id }) => id !== lantern.id);
  assert.deepEqual(
    unrelated.map(({ id }) => id),
    ["stand"],
  );
  assert.deepEqual(
    after.entities.filter(({ id }) => id !== lantern.id),
    unrelated,
  );
  assert.notEqual(edited.geometry.model.sha256, lantern.geometry.model.sha256);
  return {
    entityId: lantern.id,
    nodeId: replacement.id,
    requestRevision: recipe.revision,
    savedRevision: updatedRecipe.revision,
    beforeSha256: lantern.geometry.model.sha256,
    afterSha256: edited.geometry.model.sha256,
    unchangedEntityIds: unrelated.map(({ id }) => id),
  };
}

function reviewReply(
  project,
  phase,
  finalVerdict = "accept",
  reviewOrdinal = 1,
  twoCorrections = false,
  acceptReview = false,
  inspectObject = false,
  scope = "visual+structural",
) {
  if (phase === "review" && !acceptReview) {
    const second = reviewOrdinal === 2;
    const correctionCommands = second
      ? [{ type: "set_environment", sky: "#88ccff" }]
      : [
          { type: "set_environment", sky: "#aabbff" },
          inspectObject
            ? {
                type: "set_geometry",
                id: "lantern",
                geometry: lanternGeometry(1, 5, 1.05),
              }
            : { type: "set_material", id: "lantern", color: "#ff4b9e" },
        ];
    const corrections = [
      ...correctionCommands,
      { type: "commit_revision", message: "Review correction applied." },
    ];
    const corrected = corrections.reduce(applyJournalCommand, project);
    const digest = sceneDigest(corrected);
    return {
      review: {
        version: 1,
        projectId: project.id,
        reviewedRevision: project.revision,
        scope,
        verdict: "revise",
        summary: inspectObject
          ? "The lantern body needs a targeted correction."
          : "The sky needs a targeted correction.",
        issues: inspectObject
          ? [
              {
                summary: "The lantern body is too narrow.",
                entityIds: ["lantern"],
              },
            ]
          : [{ summary: "The sky is too pale.", entityIds: [] }],
        corrections: correctionCommands,
      },
      corrections,
      binding: { revision: corrected.revision, digest },
      revision: corrected.revision,
      digest,
      scope,
      remainingCalls: twoCorrections && !second ? 2 : 1,
    };
  }
  const digest = sceneDigest(project);
  return {
    review: {
      version: 1,
      projectId: project.id,
      reviewedRevision: project.revision,
      scope,
      verdict: finalVerdict,
      summary:
        finalVerdict === "accept"
          ? "The corrected scene is ready."
          : "The lantern still needs a hanging chain.",
      issues:
        finalVerdict === "accept"
          ? []
          : [
              {
                summary: "The lantern has no visible hanging chain.",
                entityIds: ["lantern"],
              },
            ],
      corrections: [],
    },
    corrections: [],
    binding: { revision: project.revision, digest },
    revision: project.revision,
    digest,
    scope,
    remainingCalls: 0,
  };
}

function applyJournalCommand(project, command) {
  let next = { ...project };
  if (command.type === "reserve_entity") {
    next = {
      ...next,
      entities: [...next.entities, { ...command.entity, stage: "seed" }],
    };
  } else if (command.type === "set_geometry") {
    next = {
      ...next,
      entities: next.entities.map((entity) =>
        entity.id !== command.id
          ? entity
          : {
              ...entity,
              geometry: command.geometry,
              stage: command.geometry.detail === "refined" ? "ready" : "coarse",
            },
      ),
    };
  } else if (command.type === "set_environment") {
    next = {
      ...next,
      environment: {
        ...next.environment,
        ...(command.sky === undefined ? {} : { sky: command.sky }),
        ...(command.ground === undefined ? {} : { ground: command.ground }),
        ...(command.water === undefined ? {} : { water: command.water }),
      },
    };
  } else if (command.type === "set_material") {
    next = {
      ...next,
      entities: next.entities.map((entity) =>
        entity.id !== command.id
          ? entity
          : {
              ...entity,
              color: command.color,
              geometry: entity.geometry
                ? { ...entity.geometry, tint: command.color }
                : undefined,
            },
      ),
    };
  } else if (command.type === "commit_revision") {
    next = {
      ...next,
      messages: [
        ...next.messages,
        { role: "assistant", text: command.message },
      ],
    };
  }
  return { ...next, revision: project.revision + 1 };
}

function cloudProjectView(project, snapshotToken) {
  return {
    id: project.id,
    title: project.title,
    revision: project.revision,
    snapshot: project,
    snapshotToken,
    updatedAt: "2026-09-22T00:00:00.000Z",
    publicUrl: null,
    publicationRevision: null,
  };
}

function localOnlyDraftProject() {
  return {
    version: 1,
    id: "local-only-saved-world",
    title: "A local saved world",
    seed: 42,
    revision: 2,
    entities: [
      {
        id: "local-ground",
        label: "Ground",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#91b977",
        geometry: { kind: "platform", detail: "refined", tint: "#91b977" },
        stage: "ready",
      },
    ],
    environment: { sky: "#dceee9", ground: "#91b977", water: "#59bdbb" },
    messages: [],
  };
}

function runView(run) {
  return {
    run: {
      id: run.id,
      projectId: run.projectId,
      sequence: run.sequence,
      state: run.state,
      checkpoint: run.checkpoint,
      recoveryCheckpoint: run.recoveryCheckpoint,
      prompt: run.prompt,
      ...(run.selected === undefined ? {} : { selected: run.selected }),
      baseRevision: run.baseRevision,
      cloudBaselineCurrent: true,
    },
  };
}

function recoveryCheckpoint(project) {
  return {
    ...project,
    entities: project.entities.filter((entity) => entity.stage === "ready"),
  };
}

async function runRenderer(
  renderer,
  {
    finalVerdict = "accept",
    twoCorrections = false,
    interruptedReviewMode,
    inspectObject = false,
    keepVersion = false,
  } = {},
) {
  const reviewFailure = interruptedReviewMode !== undefined;
  const rejectCandidate = inspectObject && finalVerdict === "revise";
  const gatedPhase = keepVersion
    ? "review"
    : rejectCandidate
      ? "final-review"
      : undefined;
  const reviewReplyGate = Promise.withResolvers();
  const scenarioName = keepVersion
    ? `${renderer}-keep-version`
    : twoCorrections
      ? `${renderer}-two-corrections`
      : reviewFailure
        ? `${renderer}-interrupted-review-${interruptedReviewMode}`
        : finalVerdict === "accept"
          ? renderer
          : `${renderer}-partial`;
  const evidenceName = inspectObject
    ? `${scenarioName}-object-inspection`
    : scenarioName;
  const args =
    renderer === "software"
      ? ["--disable-gpu"]
      : [
          "--use-gl=angle",
          "--use-angle=swiftshader",
          "--enable-unsafe-swiftshader",
        ];
  const browser = await chromium.launch({ args: ["--no-sandbox", ...args] });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  await context.addInitScript(() => {
    window.__orbsieSceneReviewFixture = {};
  });
  if (renderer === "software")
    await context.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, attributes) {
        if (
          kind === "webgl2" ||
          kind === "webgl" ||
          kind === "experimental-webgl"
        )
          return null;
        return getContext.call(this, kind, attributes);
      };
    });
  const page = await context.newPage();
  const requests = [];
  let clientCorrelation;
  let resumedClientCorrelation;
  const pageErrors = [];
  const consoleErrors = [];
  const requestFailures = [];
  const unexpectedRequests = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("requestfailed", (request) =>
    requestFailures.push({
      url: request.url(),
      failure: request.failure()?.errorText ?? "unknown",
    }),
  );
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith("http") && url.origin !== origin) {
      unexpectedRequests.push(url.href);
      await route.abort();
      return;
    }
    await route.fallback();
  });
  await context.route("**/api/config", (route) =>
    route.fulfill({
      json: {
        accounts: false,
        publishing: false,
        google: false,
        chatgptHosted: false,
        chatgptGeneration: false,
        authoringReview: true,
      },
    }),
  );
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 67, limit: 100 } }),
  );
  await context.route("**/api/models", (route) =>
    route.fulfill({ json: { models: [] } }),
  );
  await context.route("**/api/projects", (route) =>
    route.fulfill({ json: { projects: [] } }),
  );
  await context.route("**/api/generate", async (route) => {
    const body = route.request().postDataJSON();
    if (inspectObject && body.prompt === openingEditPrompt) {
      requests.push({ kind: "follow-up", body });
      const commands = [
        keepVersion ? { ...openingPatch, expectedRevision: 0 } : openingPatch,
        { type: "commit_revision", message: "Widened the opening." },
      ];
      await route.fulfill({
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson",
          "X-Orbsie-Authoring-Run-Id": followUpRunId,
          "X-Orbsie-Review-Image-Supported": "0",
        },
        body: `${commands.map((command) => JSON.stringify(command)).join("\n")}\n`,
      });
      return;
    }
    requests.push({ kind: "initial", body });
    clientCorrelation = route.request().headers()["x-orbsie-client-run-id"];
    assert.match(clientCorrelation, /^[0-9a-f-]{36}$/);
    assert.equal(body.authoringReview, true);
    if (inspectObject) assert.equal(body.browserModeling, true);
    await route.fulfill({
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-store",
        "X-Orbsie-Authoring-Run-Id": authoringRunId,
        "X-Orbsie-Review-Image-Supported": rejectCandidate ? "0" : "1",
      },
      body: streamBody(inspectObject),
    });
  });
  await context.route("**/api/generate/review/start", async (route) => {
    const body = route.request().postDataJSON();
    requests.push({ kind: "review-start", body });
    assert.equal(body.priorRunId, authoringRunId);
    assert.equal(body.prompt, "Build a lantern");
    assert.equal(body.project.id, requests[0].body.project.id);
    assert.equal(body.project.revision, requests[1].body.project.revision);
    assert.equal(body.provider, "free");
    resumedClientCorrelation = route.request().headers()[
      "x-orbsie-client-run-id"
    ];
    assert.match(resumedClientCorrelation, /^[0-9a-f-]{36}$/);
    const startOrdinal = requests.filter(
      (request) => request.kind === "review-start",
    ).length;
    if (interruptedReviewMode === "resume-start-retry" && startOrdinal === 1) {
      await route.abort();
      return;
    }
    await route.fulfill({
      status: 200,
      headers: { "Cache-Control": "no-store" },
      json: {
        runId: resumedAuthoringRunId,
        reviewImageSupported: true,
      },
    });
  });
  await context.route("**/api/generate/review", async (route) => {
    const body = route.request().postDataJSON();
    const phase = body.phase;
    if (body.runId === followUpRunId) {
      assert.equal(phase, "review");
      assert.equal(body.prompt, openingEditPrompt);
      requests.push({ kind: "follow-up-review", body });
      await route.fulfill({
        json: reviewReply(
          body.project,
          "final-review",
          "accept",
          0,
          false,
          false,
          true,
          "structural-only",
        ),
      });
      return;
    }
    requests.push({ kind: phase, body });
    assert.equal(
      route.request().headers()["x-orbsie-client-run-id"],
      body.runId === authoringRunId
        ? clientCorrelation
        : resumedClientCorrelation,
    );
    assert.equal(
      body.runId,
      body.runId === authoringRunId ? authoringRunId : resumedAuthoringRunId,
    );
    assert.equal(body.project.id, requests[0].body.project.id);
    if (rejectCandidate) {
      assert.equal(body.reviewImage, undefined);
      assert.equal(body.structuralObservations.renderer, undefined);
      assert.equal(body.structuralObservations.renderedRevision, undefined);
    } else {
      assert.equal(body.reviewImage.projectId, body.project.id);
      assert.equal(body.reviewImage.revision, body.project.revision);
      assert.equal(body.structuralObservations.renderer, renderer);
    }
    assert.equal(body.structuralObservations.revision, body.project.revision);
    const reviewOrdinal = requests.filter(
      (request) => request.kind === "review",
    ).length;
    if (reviewFailure && reviewOrdinal === 1) {
      assert.equal(phase, "review");
      await route.fulfill({
        status: 502,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
        body: JSON.stringify({ error: "Synthetic review failure." }),
      });
      return;
    }
    if (phase === gatedPhase) await reviewReplyGate.promise;
    await route.fulfill({
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
      body: JSON.stringify(
        reviewReply(
          body.project,
          phase,
          finalVerdict,
          reviewOrdinal,
          twoCorrections,
          body.runId === resumedAuthoringRunId,
          inspectObject,
          rejectCandidate ? "structural-only" : "visual+structural",
        ),
      ),
    });
  });

  try {
    await page.goto(base);
    await expect(page.locator("canvas")).toBeVisible();
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible();
    await page
      .getByPlaceholder("What experience to build?")
      .fill("Build a lantern");
    await expect(page.getByTestId("authoring-review-toggle")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Free · 67% left" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Create", exact: true }).click();
    if (gatedPhase) {
      const latestActivity = page.locator(".authoring-activity-latest p");
      await expect
        .poll(() => requests.at(-1)?.kind, { timeout: 15_000 })
        .toBe(gatedPhase);
      const accepted = requests[1].body.project;
      const firstInspection = assertObjectInspection(requests[1], 4);
      await assertSavedObjectVersion(page, accepted);

      let candidateInspection;
      let followUpEdit;
      if (keepVersion) {
        const keep = page.getByRole("button", {
          name: "Use this version",
          exact: true,
        });
        await keep.click();
        await expect(latestActivity).toHaveText(
          "Version kept. You can ask for another change.",
        );
        await expect(keep).toHaveCount(0);
        reviewReplyGate.resolve();
        await waitForRenderedObjectVersion(page, renderer, accepted);
        const kept = await assertSavedObjectVersion(page, accepted);
        await page.screenshot({ path: `${output}/${evidenceName}.png` });
        followUpEdit = await editLanternOpening(page, kept, requests, 0);
        assert.deepEqual(
          requests.map(({ kind }) => kind),
          ["initial", "review", "follow-up", "follow-up-review"],
        );
      } else {
        const staged = requests.at(-1);
        candidateInspection = assertObjectInspection(staged, 5);
        assert(candidateInspection.revision > firstInspection.revision);
        assert.notEqual(
          candidateInspection.objects[0].sha256,
          firstInspection.objects[0].sha256,
        );
        await waitForRenderedObjectVersion(page, renderer, staged.body.project);
        await page.screenshot({
          path: `${output}/${evidenceName}-candidate.png`,
        });
        reviewReplyGate.resolve();
        await expect(latestActivity).toHaveText(
          "Kept the saved version. The final review found: The lantern has no visible hanging chain.",
          { timeout: 15_000 },
        );
        await waitForRenderedObjectVersion(page, renderer, accepted);
        await assertSavedObjectVersion(page, accepted);
        await page.reload();
        await waitForRenderedObjectVersion(page, renderer, accepted);
        await assertSavedObjectVersion(page, accepted);
        await page.screenshot({
          path: `${output}/${evidenceName}-reloaded.png`,
        });
        assert.deepEqual(
          requests.map(({ kind }) => kind),
          ["initial", "review", "final-review"],
        );
      }
      assert.deepEqual(unexpectedRequests, []);
      return {
        renderer,
        savedRevision: accepted.revision,
        requestKinds: requests.map(({ kind }) => kind),
        firstInspection,
        ...(candidateInspection
          ? { candidateInspection, rejectedCandidateRestoredAfterReload: true }
          : { keptVersion: true, followUpEdit }),
      };
    }
    if (reviewFailure) {
      await expect(page.locator(".authoring-activity-latest p")).toHaveText(
        "Scene saved, but review could not finish.",
        { timeout: 15_000 },
      );
      assert.equal(requests.length, 2);
      assert.equal(requests[1].kind, "review");
      const firstInspection = inspectObject
        ? assertObjectInspection(requests[1], 4)
        : undefined;
      const saved = await storageSnapshot(page);
      assert.equal(saved.project.revision, requests[1].body.project.revision);
      assert.deepEqual(
        saved.project.entities.map((entity) => entity.id),
        requests[1].body.project.entities.map((entity) => entity.id),
      );
      const continuation = page.getByTestId("interrupted-review-continuation");
      const resume = page.getByTestId("interrupted-review-resume");
      const toast = page.locator(".toast.error");
      const toastResume = toast.getByRole("button", {
        name: "Resume the saved scene review",
        exact: true,
      });
      await expect(continuation).toBeVisible();
      await expect(resume).toBeVisible();
      await expect(toast).toContainText(
        "Scene saved, but review could not finish.",
      );
      await expect(toastResume).toBeVisible();
      await expect(toastResume).toHaveText("Resume review");
      await expect(toastResume).toBeEnabled();
      await expect(resume).toBeEnabled();
      await expect(
        toast.getByRole("button", { name: /Try again|Continue building/ }),
      ).toHaveCount(0);
      await expect(page.locator(".review-continuation-cost")).toHaveText(
        "Uses your free allowance.",
      );
      await page.screenshot({
        path: `${output}/${evidenceName}-desktop.png`,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(continuation).toBeVisible();
      await expect(resume).toBeVisible();
      await expect(toastResume).toBeVisible();
      for (const control of [resume, continuation, toastResume]) {
        const bounds = await control.boundingBox();
        assert(bounds);
        assert(bounds.x >= 0);
        assert(bounds.x + bounds.width <= 390);
      }
      await page.screenshot({
        path: `${output}/${evidenceName}-phone.png`,
      });
      if (interruptedReviewMode === "draft") {
        await continuation.click();
        await expect(
          page.getByRole("textbox", { name: "What experience to build?" }),
        ).toHaveValue(
          "Continue improving the saved scene based on the original request: Build a lantern",
        );
        assert.equal(
          requests.length,
          2,
          "drafting a continuation must not call the model",
        );
        await page.getByRole("button", { name: "Undo last change" }).click();
        await expect(continuation).toHaveCount(0);
        await expect(toastResume).toHaveCount(0);
        assert.equal(requests.length, 2);
        return {
          renderer,
          savedRevision: saved.project.revision,
          requestKinds: requests.map((request) => request.kind),
          draftedPrompt: `Continue improving the saved scene based on the original request: ${requests[0].body.prompt}`,
          extraRequestsAfterDraft: 0,
          continuationHiddenAfterRevisionChange: true,
        };
      }

      if (interruptedReviewMode === "resume") {
        await page.reload();
        await expect(page.locator("canvas")).toBeVisible();
        await expect(resume).toBeVisible();
        await page.setViewportSize({ width: 1280, height: 900 });
      }

      const originalEntityIds = saved.project.entities.map(
        (entity) => entity.id,
      );
      const originalRevision = saved.project.revision;
      const originalProjectId = saved.project.id;
      const originalPrompt = requests[0].body.prompt;
      assert.equal(originalPrompt, "Build a lantern");
      assert.deepEqual(
        saved.project.messages
          .filter((message) => message.role === "user")
          .map((message) => message.text),
        [originalPrompt],
        "the failed create should have one copy of the user prompt",
      );
      assert.equal(
        requests.filter((request) => request.kind === "initial").length,
        1,
      );
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Play", exact: true }),
      ).toHaveClass(/active/);
      if (interruptedReviewMode === "resume-start-retry") {
        await toastResume.click();
        await expect(toast).toContainText("review start response was lost", {
          timeout: 15_000,
        });
        assert.equal(
          requests.filter((request) => request.kind === "initial").length,
          1,
        );
        assert.equal(
          requests.filter((request) => request.kind === "review-start").length,
          1,
        );
        await toastResume.click();
      } else await resume.click();
      await expect(page.locator(".authoring-activity-latest p")).toHaveText(
        "Scene verified. Changes are applied.",
        { timeout: 15_000 },
      );
      const completed = await storageSnapshot(page);
      assert.equal(completed.project.id, originalProjectId);
      assert.equal(completed.project.revision, originalRevision);
      assert.deepEqual(
        completed.project.entities.map((entity) => entity.id),
        originalEntityIds,
      );
      assert.deepEqual(
        completed.project.messages
          .filter((message) => message.role === "user")
          .map((message) => message.text),
        [originalPrompt],
      );
      assert.equal(
        requests.filter((request) => request.kind === "initial").length,
        1,
        "resuming must not send another creation request",
      );
      assert.equal(
        requests.filter((request) => request.kind === "review-start").length,
        interruptedReviewMode === "resume-start-retry" ? 2 : 1,
      );
      assert.deepEqual(
        requests
          .filter((request) => request.kind === "review-start")
          .map((request) => request.body.prompt),
        Array.from(
          {
            length: interruptedReviewMode === "resume-start-retry" ? 2 : 1,
          },
          () => originalPrompt,
        ),
      );
      assert.equal(
        requests.filter((request) => request.kind === "review").length,
        2,
      );
      const resumedReview = requests.at(-1);
      assert.equal(resumedReview.kind, "review");
      assert.equal(resumedReview.body.runId, resumedAuthoringRunId);
      const resumedInspection = inspectObject
        ? assertObjectInspection(resumedReview, 4)
        : undefined;
      assert.deepEqual(resumedInspection, firstInspection);
      await expect(
        page.getByRole("button", { name: "Play", exact: true }),
      ).toHaveClass(/active/);
      await expect(resume).toHaveCount(0);
      await expect(continuation).toHaveCount(0);
      await expect(toastResume).toHaveCount(0);
      assert.deepEqual(unexpectedRequests, []);
      const rendererErrorCount =
        renderer === "software"
          ? interruptedReviewMode === "resume"
            ? 2
            : 1
          : 0;
      const expectedPageErrors = Array.from(
        { length: rendererErrorCount },
        () => "THREE.WebGLRenderer: Error creating WebGL context.",
      );
      const expectedConsoleErrors = [];
      if (rendererErrorCount > 0)
        expectedConsoleErrors.push(
          "THREE.WebGLRenderer: THREE.WebGLRenderer: Error creating WebGL context.",
        );
      if (reviewFailure)
        expectedConsoleErrors.push(
          "Failed to load resource: the server responded with a status of 502 (Bad Gateway)",
        );
      if (rendererErrorCount > 1)
        expectedConsoleErrors.push(
          "THREE.WebGLRenderer: THREE.WebGLRenderer: Error creating WebGL context.",
        );
      if (interruptedReviewMode === "resume-start-retry")
        expectedConsoleErrors.push("Failed to load resource: net::ERR_FAILED");
      assert.deepEqual(pageErrors, expectedPageErrors);
      assert.deepEqual(consoleErrors, expectedConsoleErrors);
      const lostStartFailures = requestFailures.filter(
        (failure) =>
          new URL(failure.url).pathname === "/api/generate/review/start",
      );
      assert.equal(
        lostStartFailures.length,
        interruptedReviewMode === "resume-start-retry" ? 1 : 0,
      );
      assert(
        requestFailures.every((failure) =>
          new URL(failure.url).pathname === "/api/generate/review/start"
            ? ["net::ERR_ABORTED", "net::ERR_FAILED"].includes(failure.failure)
            : failure.failure === "net::ERR_ABORTED",
        ),
      );
      return {
        renderer,
        mode: interruptedReviewMode,
        projectId: completed.project.id,
        revision: completed.project.revision,
        entityIds: originalEntityIds,
        requestKinds: requests.map((request) => request.kind),
        creationRequests: requests.filter(
          (request) => request.kind === "initial",
        ).length,
        resumedStarts: requests.filter(
          (request) => request.kind === "review-start",
        ).length,
        userPromptCount: completed.project.messages.filter(
          (message) => message.role === "user",
        ).length,
        playPreserved: true,
        ...(firstInspection ? { firstInspection, resumedInspection } : {}),
      };
    }
    const terminalMessage =
      finalVerdict === "accept"
        ? "Scene verified. Changes are applied."
        : "The correction was applied; the final review still found: The lantern has no visible hanging chain.";
    await expect(page.locator(".authoring-activity-latest p")).toHaveText(
      terminalMessage,
      { timeout: 15_000 },
    );
    const finalIndex = twoCorrections ? 3 : 2;
    assert.equal(requests.length, finalIndex + 1);
    const reviewRequests = requests.slice(1);
    assert.equal(requests[1].kind, "review");
    if (twoCorrections) assert.equal(requests[2].kind, "review");
    assert.equal(requests[finalIndex].kind, "final-review");
    assert.equal(
      requests[2].body.project.revision > requests[1].body.project.revision,
      true,
    );
    if (twoCorrections)
      assert(
        requests[3].body.project.revision > requests[2].body.project.revision,
      );
    assert.equal(
      requests[finalIndex].body.reviewImage.revision,
      requests[finalIndex].body.project.revision,
    );
    assert.equal(requests[2].body.project.environment.sky, "#aabbff");
    const firstInspection = inspectObject
      ? assertObjectInspection(requests[1], 4)
      : undefined;
    const correctedInspection = inspectObject
      ? assertObjectInspection(requests[finalIndex], 5)
      : undefined;
    if (firstInspection && correctedInspection) {
      assert.notEqual(
        firstInspection.objects[0].sha256,
        correctedInspection.objects[0].sha256,
        "the correction must inspect the newly baked model",
      );
    }
    const initialImageDigest = imageDigest(requests[1].body.reviewImage.image);
    const correctedImageDigest = imageDigest(
      requests[2].body.reviewImage.image,
    );
    assert.notEqual(
      initialImageDigest,
      correctedImageDigest,
      "corrected rendered revision must change the captured pixels",
    );
    const finalImageDigest = imageDigest(
      requests[finalIndex].body.reviewImage.image,
    );
    if (twoCorrections)
      assert.notEqual(
        correctedImageDigest,
        finalImageDigest,
        "second correction must change the captured pixels again",
      );
    const messageTexts = await page
      .locator(".chat-messages .message")
      .allTextContents();
    const initialCommitIndex = messageTexts.findIndex((text) =>
      text.includes("Applied."),
    );
    const correctionCommitIndex = messageTexts.findIndex((text) =>
      text.includes("Review correction applied."),
    );
    const terminalIndex = messageTexts.findIndex((text) =>
      text.includes(terminalMessage),
    );
    assert(initialCommitIndex >= 0);
    assert(correctionCommitIndex > initialCommitIndex);
    assert(terminalIndex > correctionCommitIndex);
    assert.match(
      messageTexts.at(-1) ?? "",
      new RegExp(
        finalVerdict === "accept"
          ? "Scene verified"
          : "final review still found",
      ),
    );
    const saved = await storageSnapshot(page);
    assert.equal(
      saved.project.environment.sky,
      twoCorrections ? "#88ccff" : "#aabbff",
    );
    assert.equal(
      saved.project.revision,
      requests[finalIndex].body.project.revision,
    );
    const continuation = page.getByTestId("authoring-review-continuation");
    if (finalVerdict === "revise") {
      assert(
        saved.project.messages.some(
          (message) =>
            message.text ===
            "The final review still found: The lantern has no visible hanging chain.",
        ),
      );
      await expect(continuation).toBeVisible();
      await continuation.click();
      await expect(
        page.getByRole("textbox", { name: "What experience to build?" }),
      ).toHaveValue(
        "Continue improving the scene and address this remaining review finding: The lantern has no visible hanging chain.",
      );
      assert.equal(
        requests.length,
        3,
        "drafting a continuation must not call the model",
      );
      await expect(continuation).toBeVisible();
    } else {
      await expect(continuation).toHaveCount(0);
    }

    await page.screenshot({ path: `${output}/${evidenceName}-desktop.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".chat-panel")).toBeVisible();
    await expect(page.getByTestId("authoring-review-toggle")).toHaveCount(0);
    const bounds = await page
      .locator(".authoring-activity-message")
      .evaluateAll((elements) =>
        elements.map((element) => {
          const box = element.getBoundingClientRect();
          return { x: box.x, width: box.width };
        }),
      );
    assert(bounds.every((box) => box.x >= 0 && box.x + box.width <= 390));
    if (finalVerdict === "revise") {
      const buttonBox = await continuation.boundingBox();
      assert(buttonBox);
      assert(buttonBox.x >= 0 && buttonBox.x + buttonBox.width <= 390);
    }
    await page.screenshot({ path: `${output}/${evidenceName}-phone.png` });
    let followUpEdit;
    if (inspectObject) {
      await page.setViewportSize({ width: 1280, height: 900 });
      followUpEdit = await editLanternOpening(page, saved.project, requests);
      assert.equal(requests.length, finalIndex + 3);
    }
    assert.deepEqual(unexpectedRequests, []);
    const allowedPageErrors =
      renderer === "software"
        ? ["THREE.WebGLRenderer: Error creating WebGL context."]
        : [];
    const allowedConsoleErrors =
      renderer === "software"
        ? [
            "THREE.WebGLRenderer: THREE.WebGLRenderer: Error creating WebGL context.",
          ]
        : [];
    assert.deepEqual(pageErrors, allowedPageErrors);
    assert.deepEqual(consoleErrors, allowedConsoleErrors);
    assert(
      requestFailures.every(
        (failure) => failure.failure === "net::ERR_ABORTED",
      ),
    );
    return {
      renderer,
      finalVerdict,
      requestKinds: requests.map((request) => request.kind),
      initialRevision: requests[1].body.project.revision,
      correctedRevision: requests[finalIndex].body.project.revision,
      requestScopes: reviewRequests.map((request) =>
        request.body.reviewImage ? "visual+structural" : "structural-only",
      ),
      captureBytes: reviewRequests.map(
        (request) => request.body.reviewImage.image.length,
      ),
      captureDigests: twoCorrections
        ? [initialImageDigest, correctedImageDigest, finalImageDigest]
        : [initialImageDigest, correctedImageDigest],
      ...(firstInspection ? { firstInspection, correctedInspection } : {}),
      ...(followUpEdit ? { followUpEdit } : {}),
      pageErrors,
      consoleErrors,
      requestFailures,
      unexpectedRequests,
    };
  } catch (error) {
    console.error("Renderer fixture failed", {
      renderer,
      finalVerdict,
      requests: requests.map((request) => request.kind),
      activity: await page
        .locator(".authoring-activity-message")
        .allTextContents(),
      appError: await page.locator(".chat-error").allTextContents(),
      rendererAvailability: await page
        .locator("[data-renderer-availability]")
        .getAttribute("data-renderer-availability"),
      captureState: await page.evaluate(
        (kind) => window.__orbsieSceneReviewFixture?.[kind]?.read?.(),
        renderer,
      ),
      pageErrors,
      consoleErrors,
      requestFailures,
    });
    throw error;
  } finally {
    reviewReplyGate.resolve();
    await browser.close();
  }
}

async function runSignedInJournalScenario(
  conflict,
  resumeAfterFailure = false,
  staleCloudDuringResume = false,
  localOnlySavedDraft = false,
  exactCloudResume = false,
) {
  const renderer = "software";
  const browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-gpu"],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  await context.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, attributes) {
      if (
        kind === "webgl2" ||
        kind === "webgl" ||
        kind === "experimental-webgl"
      )
        return null;
      return getContext.call(this, kind, attributes);
    };
  });
  const page = await context.newPage();
  const requests = [];
  const cloudEvents = [];
  const generationEvents = [];
  const pageErrors = [];
  const consoleErrors = [];
  const requestFailures = [];
  const unexpectedRequests = [];
  const state = {
    cloudProject: undefined,
    cloudToken: undefined,
    putCount: 0,
    conflictRead: false,
    runs: new Map(),
    latestRunId: undefined,
  };
  const initialToken = "a".repeat(64);
  const exactResumeToken = "e".repeat(64);
  const correctedToken = "b".repeat(64);
  const secondCorrectedToken = "d".repeat(64);
  const conflictToken = "c".repeat(64);
  const revisionOffset = localOnlySavedDraft ? 2 : 0;
  let recovery;
  let clientCorrelation;
  let resumedClientCorrelation;
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("requestfailed", (request) =>
    requestFailures.push({
      url: request.url(),
      failure: request.failure()?.errorText ?? "unknown",
    }),
  );
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith("http") && url.origin !== origin) {
      unexpectedRequests.push(url.href);
      await route.abort();
      return;
    }
    await route.fallback();
  });
  await context.route("**/api/config", (route) =>
    route.fulfill({
      json: {
        accounts: true,
        publishing: false,
        google: false,
        chatgptHosted: false,
        chatgptGeneration: false,
        authoringReview: true,
      },
    }),
  );
  await context.route("**/api/auth/get-session", (route) =>
    route.fulfill({
      json: {
        user: {
          id: "fixture-user",
          name: "Fixture User",
          isAnonymous: false,
        },
      },
    }),
  );
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } }),
  );
  await context.route("**/api/models", (route) =>
    route.fulfill({ json: { models: [] } }),
  );
  await context.route("**/api/projects**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET") {
      const id = url.searchParams.get("id");
      if (!id) {
        await route.fulfill({
          json: {
            projects: state.cloudProject
              ? [cloudProjectView(state.cloudProject, state.cloudToken)]
              : [],
          },
        });
        return;
      }
      if (!state.cloudProject) {
        cloudEvents.push({ kind: "get-missing", projectId: id });
        await route.fulfill({
          status: 404,
          json: { error: "World not found." },
        });
        return;
      }
      assert.equal(id, state.cloudProject.id);
      if (conflict && !state.conflictRead) {
        state.conflictRead = true;
        const concurrent = {
          ...state.cloudProject,
          revision: state.cloudProject.revision + 1,
          environment: {
            ...state.cloudProject.environment,
            sky: "#ff0000",
          },
        };
        cloudEvents.push({
          kind: "get-latest",
          revision: concurrent.revision,
          snapshotToken: conflictToken,
        });
        await route.fulfill({
          json: { project: cloudProjectView(concurrent, conflictToken) },
        });
        return;
      }
      cloudEvents.push({
        kind: "get-latest",
        revision: state.cloudProject.revision,
        snapshotToken: state.cloudToken,
      });
      await route.fulfill({
        json: {
          project: cloudProjectView(state.cloudProject, state.cloudToken),
        },
      });
      return;
    }
    assert.equal(request.method(), "PUT");
    const body = request.postDataJSON();
    state.putCount += 1;
    const putEvent = {
      kind: "put",
      count: state.putCount,
      revision: body.project.revision,
      baseRevision: body.baseRevision,
      baseSnapshotToken: body.baseSnapshotToken,
    };
    cloudEvents.push(putEvent);
    if (!state.cloudProject) {
      assert.equal(body.baseRevision, null);
      assert.equal(body.baseSnapshotToken, null);
      state.cloudProject = body.project;
      state.cloudToken = initialToken;
    } else {
      if (conflict) {
        throw Error("A conflicting correction segment attempted a second PUT.");
      }
      assert.equal(body.baseRevision, state.cloudProject.revision);
      assert.equal(body.baseSnapshotToken, state.cloudToken);
      state.cloudProject = body.project;
      state.cloudToken =
        state.putCount === 2
          ? correctedToken
          : state.putCount === 3
            ? secondCorrectedToken
            : assert.fail("A fourth signed-in cloud snapshot was unexpected.");
    }
    putEvent.snapshotToken = state.cloudToken;
    await route.fulfill({
      json: {
        revision: body.project.revision,
        snapshotToken: state.cloudToken,
        archivePending: false,
      },
    });
  });
  await context.route("**/api/generation-runs**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      const run = {
        id: body.runId,
        projectId: body.project.id,
        sequence: 0,
        state: "running",
        checkpoint: body.project,
        recoveryCheckpoint: body.project,
        prompt: body.prompt,
        selected: body.selected,
        baseRevision: body.project.revision,
      };
      state.runs.set(run.id, run);
      state.latestRunId = run.id;
      generationEvents.push({
        kind: "start",
        runId: run.id,
        projectRevision: body.project.revision,
      });
      await route.fulfill({ json: runView(run) });
      return;
    }
    if (request.method() === "PUT") {
      const body = request.postDataJSON();
      const run = state.runs.get(body.runId);
      assert(run, `unknown generation run ${body.runId}`);
      assert.equal(body.envelope.sequence, run.sequence + 1);
      run.checkpoint = applyJournalCommand(
        run.checkpoint,
        body.envelope.command,
      );
      run.recoveryCheckpoint = recoveryCheckpoint(run.checkpoint);
      run.sequence = body.envelope.sequence;
      if (body.envelope.command.type === "commit_revision")
        run.state = "complete";
      generationEvents.push({
        kind: "append",
        runId: run.id,
        sequence: run.sequence,
        command: body.envelope.command.type,
        envelopeCommand: body.envelope.command,
        checkpoint: run.checkpoint,
      });
      await route.fulfill({ json: runView(run) });
      return;
    }
    if (request.method() === "PATCH") {
      const body = request.postDataJSON();
      const run = state.runs.get(body.runId);
      assert(run);
      run.state = "cancelled";
      await route.fulfill({ json: runView(run) });
      return;
    }
    assert.equal(request.method(), "GET");
    const runId = url.searchParams.get("runId");
    const projectId = url.searchParams.get("projectId");
    const run = runId
      ? state.runs.get(runId)
      : [...state.runs.values()]
          .reverse()
          .find((entry) => entry.projectId === projectId);
    assert(run);
    generationEvents.push({
      kind: "read",
      runId: run.id,
      by: runId ? "id" : "project",
    });
    await route.fulfill({ json: runView(run) });
  });
  await context.route("**/api/generate", async (route) => {
    const body = route.request().postDataJSON();
    requests.push({ kind: "initial", body });
    clientCorrelation = route.request().headers()["x-orbsie-client-run-id"];
    assert.match(clientCorrelation, /^[0-9a-f-]{36}$/);
    assert.equal(body.authoringReview, true);
    await route.fulfill({
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-store",
        "X-Orbsie-Authoring-Run-Id": authoringRunId,
        "X-Orbsie-Review-Image-Supported": "1",
      },
      body: streamBody(),
    });
  });
  await context.route("**/api/generate/review/start", async (route) => {
    const body = route.request().postDataJSON();
    requests.push({ kind: "review-start", body });
    assert(resumeAfterFailure);
    assert.equal(body.priorRunId, authoringRunId);
    assert.equal(body.prompt, requests[0].body.prompt);
    assert.equal(body.project.id, requests[0].body.project.id);
    assert.equal(body.provider, "free");
    resumedClientCorrelation = route.request().headers()[
      "x-orbsie-client-run-id"
    ];
    assert.match(resumedClientCorrelation, /^[0-9a-f-]{36}$/);
    await route.fulfill({
      status: 200,
      headers: { "Cache-Control": "no-store" },
      json: {
        runId: resumedAuthoringRunId,
        reviewImageSupported: true,
      },
    });
  });
  await context.route("**/api/generate/review", async (route) => {
    const body = route.request().postDataJSON();
    requests.push({ kind: body.phase, body });
    assert.equal(
      route.request().headers()["x-orbsie-client-run-id"],
      body.runId === authoringRunId
        ? clientCorrelation
        : resumedClientCorrelation,
    );
    assert.equal(
      body.runId,
      body.runId === authoringRunId ? authoringRunId : resumedAuthoringRunId,
    );
    const reviewOrdinal = requests.filter(
      (request) => request.kind === "review",
    ).length;
    if (resumeAfterFailure && reviewOrdinal === 1) {
      assert.equal(body.runId, authoringRunId);
      await route.fulfill({
        status: 502,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
        body: JSON.stringify({ error: "Synthetic review failure." }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
      body: JSON.stringify(
        reviewReply(
          body.project,
          body.phase,
          "accept",
          reviewOrdinal,
          !conflict && !resumeAfterFailure,
        ),
      ),
    });
  });

  try {
    await page.goto(base);
    await expect(page.locator("canvas")).toBeVisible();
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible();
    if (localOnlySavedDraft) {
      await page.evaluate(async (project) => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open("keyval-store", 1);
          request.onupgradeneeded = () =>
            request.result.createObjectStore("keyval");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => resolve(request.result);
        });
        await new Promise((resolve, reject) => {
          const transaction = db.transaction("keyval", "readwrite");
          const store = transaction.objectStore("keyval");
          store.put({ project }, "orbsie-draft");
          store.put({ [project.id]: project }, "orbsie-library");
          transaction.oncomplete = resolve;
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error);
        });
        db.close();
      }, localOnlyDraftProject());
      await page.reload();
      await expect(page.locator("canvas")).toBeVisible();
      await page
        .getByRole("button", { name: "Continue your saved world" })
        .click();
      await expect(
        page.locator("[data-renderer-availability=ready]"),
      ).toBeVisible();
      const openedDraft = await storageSnapshot(page);
      assert.equal(openedDraft.project.id, localOnlyDraftProject().id);
    }
    const promptBox = localOnlySavedDraft
      ? page.locator("#prompt")
      : page.getByPlaceholder("What experience to build?");
    await promptBox.fill("Build a lantern");
    await expect(page.getByTestId("authoring-review-toggle")).toHaveCount(0);
    await page
      .getByRole("button", {
        name: localOnlySavedDraft ? /^(?:Change this|Send)$/ : "Create",
        exact: true,
      })
      .click();
    await expect(page.locator(".authoring-activity-latest p")).toHaveText(
      conflict || resumeAfterFailure
        ? "Scene saved, but review could not finish."
        : "Scene verified. Changes are applied.",
      { timeout: 15_000 },
    );
    if (resumeAfterFailure) {
      assert.equal(requests.length, 2);
      const resume = page.getByTestId("interrupted-review-resume");
      await expect(resume).toBeVisible();
      await expect(page.locator(".review-continuation-cost")).toHaveText(
        "Uses your free allowance.",
      );
      if (exactCloudResume) {
        assert(!staleCloudDuringResume);
        const interruptedSave = await storageSnapshot(page);
        assert(state.cloudProject);
        state.cloudProject = interruptedSave.project;
        state.cloudToken = exactResumeToken;
      }
      if (staleCloudDuringResume) {
        assert(state.cloudProject);
        state.cloudProject = {
          ...state.cloudProject,
          revision: state.cloudProject.revision + 1,
        };
        state.cloudToken = conflictToken;
      }
      await page.reload();
      await expect(page.locator("canvas")).toBeVisible();
      await page
        .getByRole("button", { name: "Continue your saved world" })
        .click();
      await expect(resume).toBeVisible();
      await resume.click();
      if (staleCloudDuringResume) {
        await expect(page.locator(".toast.error")).toContainText(
          "newer cloud save exists",
          { timeout: 10_000 },
        );
        assert.deepEqual(
          requests.map((request) => request.kind),
          ["initial", "review"],
        );
      } else {
        await expect(page.locator(".authoring-activity-latest p")).toHaveText(
          "Scene verified. Changes are applied.",
          { timeout: 15_000 },
        );
        await expect(resume).toHaveCount(0);
      }
    }

    const puts = cloudEvents.filter((event) => event.kind === "put");
    const latestReads = cloudEvents.filter(
      (event) => event.kind === "get-latest",
    );
    const starts = generationEvents.filter((event) => event.kind === "start");
    const appends = generationEvents.filter((event) => event.kind === "append");
    assert.equal(
      puts.length,
      conflict || (resumeAfterFailure && staleCloudDuringResume)
        ? 1
        : resumeAfterFailure
          ? 2
          : 3,
    );
    assert.equal(latestReads.length, conflict ? 1 : resumeAfterFailure ? 1 : 2);
    assert.equal(
      starts.length,
      conflict || (resumeAfterFailure && staleCloudDuringResume)
        ? 1
        : resumeAfterFailure
          ? 2
          : 3,
    );
    assert.equal(
      appends.length,
      conflict || (resumeAfterFailure && staleCloudDuringResume)
        ? 3
        : resumeAfterFailure
          ? 5
          : 8,
    );
    assert.equal(puts[0].baseRevision, null);
    if (localOnlySavedDraft) {
      assert.equal(puts[0].revision, revisionOffset);
      assert.equal(
        cloudEvents.filter((event) => event.kind === "get-missing").length,
        1,
      );
      assert.equal(
        requests.filter((request) => request.kind === "initial").length,
        1,
      );
      assert.deepEqual(
        state.cloudProject.messages
          .filter((message) => message.role === "user")
          .map((message) => message.text),
        ["Build a lantern"],
      );
    }
    if (conflict) {
      assert.equal(puts[0].baseSnapshotToken, null);
      assert.equal(requests.length, 2);
      assert.equal(latestReads[0].snapshotToken, conflictToken);
      assert.equal(
        appends.some((event) => event.runId === starts[1]?.runId),
        false,
      );
    } else if (resumeAfterFailure && staleCloudDuringResume) {
      assert.deepEqual(
        requests.map((request) => request.kind),
        ["initial", "review"],
      );
      assert.equal(puts[0].baseSnapshotToken, null);
      assert.equal(latestReads[0].revision, puts[0].revision + 1);
      assert.deepEqual(
        generationEvents
          .filter((event) => event.kind === "read")
          .map((event) => event.by),
        ["project"],
      );
      assert.equal(starts.length, 1);
      assert.equal(appends.length, 3);
    } else if (resumeAfterFailure) {
      assert.deepEqual(
        requests.map((request) => request.kind),
        ["initial", "review", "review-start", "review", "final-review"],
      );
      assert.equal(
        requests.filter((request) => request.kind === "initial").length,
        1,
      );
      assert.equal(requests[0].body.prompt, "Build a lantern");
      assert.equal(requests[2].body.prompt, requests[0].body.prompt);
      assert.equal(requests[3].body.prompt, requests[0].body.prompt);
      assert.equal(requests[2].body.priorRunId, authoringRunId);
      assert.equal(requests[2].body.project.revision, 3 + revisionOffset);
      assert.deepEqual(
        requests.slice(1).map((request) => request.body.project.revision),
        [3, 3, 3, 5].map((revision) => revision + revisionOffset),
      );
      assert.equal(puts.length, 2);
      assert.equal(
        puts[1].baseRevision,
        exactCloudResume ? 3 + revisionOffset : puts[0].revision,
      );
      assert.equal(
        puts[1].baseSnapshotToken,
        exactCloudResume ? exactResumeToken : initialToken,
      );
      assert.equal(puts[1].revision, 3 + revisionOffset);
      assert.equal(puts[1].snapshotToken, correctedToken);
      if (exactCloudResume) {
        assert.equal(latestReads[0].revision, 3 + revisionOffset);
        assert.equal(latestReads[0].snapshotToken, exactResumeToken);
      }
      assert.equal(starts[0].projectRevision, puts[0].revision);
      assert.equal(starts[1].projectRevision, puts[1].revision);
      assert.equal(new Set(starts.map((start) => start.runId)).size, 2);
      assert.deepEqual(
        appends
          .filter((event) => event.runId === starts[0].runId)
          .map((event) => event.sequence),
        [1, 2, 3],
      );
      assert.deepEqual(
        appends
          .filter((event) => event.runId === starts[1].runId)
          .map((event) => event.sequence),
        [1, 2],
      );
      assert.deepEqual(
        appends
          .filter((event) => event.runId === starts[1].runId)
          .map((event) => event.command),
        ["set_environment", "commit_revision"],
      );
      assert.deepEqual(
        generationEvents
          .filter((event) => event.kind === "read")
          .map((event) => event.by),
        exactCloudResume ? [] : ["project"],
      );
      const cloudCorrectionBase = state.cloudProject;
      assert(cloudCorrectionBase);
      assert.equal(cloudCorrectionBase.revision, puts[1].revision);
      assert.deepEqual(
        cloudCorrectionBase.entities.map((entity) => entity.id),
        ["lantern"],
      );
      assert.deepEqual(
        cloudCorrectionBase.messages
          .filter((message) => message.role === "user")
          .map((message) => message.text),
        ["Build a lantern"],
      );
      const cloudCorrectionRun = state.runs.get(starts[1].runId);
      assert.equal(cloudCorrectionRun.state, "complete");
      assert.equal(cloudCorrectionRun.checkpoint.revision, 5 + revisionOffset);
      assert.equal(cloudCorrectionRun.checkpoint.environment.sky, "#88ccff");
      assert.deepEqual(
        cloudCorrectionRun.checkpoint.entities.map((entity) => entity.id),
        ["lantern"],
      );
      const saved = await storageSnapshot(page);
      assert.equal(saved.project.revision, 5 + revisionOffset);
      assert.equal(saved.project.environment.sky, "#88ccff");
      assert.deepEqual(
        saved.project.messages
          .filter((message) => message.role === "user")
          .map((message) => message.text),
        ["Build a lantern"],
      );
    } else {
      assert.equal(puts[1].baseRevision, puts[0].revision);
      assert.equal(puts[1].baseSnapshotToken, initialToken);
      assert.equal(puts[2].baseRevision, puts[1].revision);
      assert.equal(puts[2].baseSnapshotToken, correctedToken);
      assert.deepEqual(
        puts.map((put) => put.snapshotToken),
        [initialToken, correctedToken, secondCorrectedToken],
      );
      assert.equal(starts[0].projectRevision, puts[0].revision);
      assert.equal(starts[1].projectRevision, puts[1].revision);
      assert.equal(starts[2].projectRevision, puts[2].revision);
      assert.equal(new Set(starts.map((start) => start.runId)).size, 3);
      assert.deepEqual(
        requests.map((request) => request.kind),
        ["initial", "review", "review", "final-review"],
      );
      assert.deepEqual(
        requests.slice(1).map((request) => request.body.project.revision),
        [3, 6, 8].map((revision) => revision + revisionOffset),
      );
      assert.deepEqual(
        latestReads.map((read) => read.snapshotToken),
        [initialToken, correctedToken],
      );
      assert.deepEqual(
        appends
          .filter((event) => event.runId === starts[0].runId)
          .map((event) => event.sequence),
        [1, 2, 3],
      );
      assert.deepEqual(
        appends
          .filter((event) => event.runId === starts[1].runId)
          .map((event) => event.sequence),
        [1, 2, 3],
      );
      assert.deepEqual(
        appends
          .filter((event) => event.runId === starts[2].runId)
          .map((event) => event.sequence),
        [1, 2],
      );

      await page.reload();
      await expect(page.locator("canvas")).toBeVisible();
      await page
        .getByRole("button", { name: "Continue your saved world" })
        .click();
      await expect(
        page.getByRole("button", { name: "Your account and cloud worlds" }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Your account and cloud worlds" })
        .click();
      await expect(
        page.getByRole("button", { name: "Recover latest generation" }),
      ).toBeVisible({ timeout: 10_000 });
      await page
        .getByRole("button", { name: "Recover latest generation" })
        .click();
      await expect(
        page.getByText(
          "Recovered the completed generation. Save it to your account when ready.",
          { exact: true },
        ),
      ).toBeVisible({ timeout: 15_000 });
      const recovered = await storageSnapshot(page);
      assert.equal(recovered.project.revision, 8 + revisionOffset);
      assert.equal(recovered.project.environment.sky, "#88ccff");
      assert.equal(
        recovered.project.entities.find((entity) => entity.id === "lantern")
          ?.color,
        "#ff4b9e",
      );
      const readsAfterReload = generationEvents.filter(
        (event) => event.kind === "read",
      );
      assert.deepEqual(
        readsAfterReload.map((event) => event.by),
        ["project", "id"],
      );
      assert.equal(
        cloudEvents.filter((event) => event.kind === "get-latest").length,
        3,
      );
      assert.equal(puts.length, 3);
      assert.equal(state.runs.get(starts[2].runId).state, "complete");
      recovery = {
        projectRevision: recovered.project.revision,
        sky: recovered.project.environment.sky,
        lanternColor: recovered.project.entities[0].color,
        generationRunId: starts[2].runId,
        generationRunState: state.runs.get(starts[2].runId).state,
      };
    }
    assert.deepEqual(unexpectedRequests, []);
    assert.deepEqual(
      pageErrors,
      Array.from(
        {
          length: conflict
            ? 1
            : resumeAfterFailure
              ? 2
              : localOnlySavedDraft
                ? 3
                : 2,
        },
        () => "THREE.WebGLRenderer: Error creating WebGL context.",
      ),
    );
    const rendererConsoleError =
      "THREE.WebGLRenderer: THREE.WebGLRenderer: Error creating WebGL context.";
    const expectedConsoleErrors = conflict
      ? [rendererConsoleError]
      : resumeAfterFailure
        ? [
            rendererConsoleError,
            "Failed to load resource: the server responded with a status of 502 (Bad Gateway)",
            rendererConsoleError,
          ]
        : localOnlySavedDraft
          ? [
              rendererConsoleError,
              rendererConsoleError,
              "Failed to load resource: the server responded with a status of 404 (Not Found)",
              rendererConsoleError,
            ]
          : [rendererConsoleError, rendererConsoleError];
    assert.deepEqual(consoleErrors, expectedConsoleErrors);
    assert(
      requestFailures.every(
        (failure) => failure.failure === "net::ERR_ABORTED",
      ),
    );
    return {
      conflict,
      resumeAfterFailure,
      staleCloudDuringResume,
      localOnlySavedDraft,
      exactCloudResume,
      requests: requests.map((request) => request.kind),
      reviewedRevisions: requests
        .slice(1)
        .map((request) => request.body.project.revision),
      cloudPuts: puts,
      cloudReads: cloudEvents.filter((event) => event.kind === "get-latest"),
      ...(recovery ? { recoveredFinalScene: recovery } : {}),
      generationStarts: starts,
      journalSegments: starts.map((start) => ({
        runId: start.runId,
        projectRevision: start.projectRevision,
        sequences: appends
          .filter((event) => event.runId === start.runId)
          .map((event) => event.sequence),
      })),
      generationAppends: appends.map((event) => ({
        runId: event.runId,
        sequence: event.sequence,
        command: event.command,
      })),
      pageErrors,
      consoleErrors,
      requestFailures,
    };
  } finally {
    await browser.close();
  }
}

async function runExtendedReopen(terminal = false) {
  const browser = await chromium.launch({
    args: [
      "--no-sandbox",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  const model = "deepseek/deepseek-v4.1-flash-1017";
  const expiresAt = Date.now() + 120_000;
  const requests = [];
  const errors = [];
  const blocked = [];
  const replyToClosedTab = Promise.withResolvers();
  let saved;
  let preview;
  let archivedCorrection;
  const remainingCalls = terminal ? 0 : 7;
  try {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.protocol.startsWith("http") && url.origin !== origin) {
        blocked.push(url.origin);
        return route.abort();
      }
      switch (url.pathname) {
        case "/api/config":
          return route.fulfill({
            json: { authoringReview: true, extendedAuthoring: true },
          });
        case "/api/trial":
          return route.fulfill({
            json: { enabled: true, remaining: 80, limit: 100 },
          });
        case "/api/auth/get-session":
          return route.fulfill({ json: null });
        case "/api/models":
          return route.fulfill({
            json: {
              models: [
                {
                  id: model,
                  name: "DeepSeek Flash",
                  inputPrice: 0,
                  cachedInputPrice: null,
                  outputPrice: 0,
                  qualityRank: 1,
                },
              ],
            },
          });
        case "/api/generate": {
          const input = request.postDataJSON();
          assert.equal(input.provider, "gateway");
          assert.equal(input.model, model);
          assert.equal(
            request.headers()["x-orbsie-authoring-profile"],
            "extended",
          );
          requests.push("generate");
          return route.fulfill({
            headers: {
              "Content-Type": "application/x-ndjson",
              "X-Orbsie-Authoring-Run-Id": authoringRunId,
              "X-Orbsie-Authoring-Profile": "extended",
              "X-Orbsie-Authoring-Deadline": String(expiresAt),
              "X-Orbsie-Review-Image-Supported": "0",
            },
            body: streamBody(false),
          });
        }
        case "/api/generate/review/start": {
          const input = request.postDataJSON();
          assert.equal(input.priorRunId, authoringRunId);
          assert.equal(input.model, model);
          assert.equal(
            request.headers()["x-orbsie-authoring-profile"],
            "extended",
          );
          assert.equal(
            request.headers()["x-orbsie-authoring-replay"],
            "restore",
          );
          assert.deepEqual(input.project, saved);
          requests.push("resume");
          return route.fulfill({
            json: {
              runId: authoringRunId,
              reviewImageSupported: false,
              remainingCalls,
              expiresAt,
              replay: [
                { phase: "review", response: archivedCorrection },
                ...(terminal
                  ? [
                      {
                        phase: "review",
                        response: reviewReply(
                          preview,
                          "review",
                          "accept",
                          1,
                          false,
                          true,
                          false,
                          "structural-only",
                        ),
                      },
                    ]
                  : []),
              ],
            },
          });
        }
        case "/api/generate/review": {
          const input = request.postDataJSON();
          assert.equal(input.runId, authoringRunId);
          assert.equal(input.phase, "review");
          requests.push("review");
          if (requests.length === 2) {
            saved = input.project;
            archivedCorrection = {
              ...reviewReply(
                saved,
                "review",
                "accept",
                1,
                false,
                false,
                false,
                "structural-only",
              ),
              remainingCalls: 8,
            };
            return route.fulfill({ json: archivedCorrection });
          }
          if (requests.length === 3) {
            assert(input.project.revision > saved.revision);
            preview = input.project;
            await replyToClosedTab.promise;
            return;
          }
          assert.deepEqual(input.project, preview);
          return route.fulfill({
            json: reviewReply(
              preview,
              "review",
              "accept",
              1,
              false,
              true,
              false,
              "structural-only",
            ),
          });
        }
        default:
          return route.fallback();
      }
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    async function connect(enableExtended) {
      await page
        .getByRole("button", { name: "Connections", exact: true })
        .click();
      await page
        .getByLabel("Provider", { exact: true })
        .selectOption("gateway");
      await page.locator("details.advanced-models summary").click();
      await page
        .locator(`.model-catalog-row[data-model-id="${model}"]`)
        .click();
      await page
        .getByLabel("API key", { exact: true })
        .fill("fixture-gateway-key");
      if (enableExtended)
        await page.getByRole("checkbox", { name: /Extended builds/i }).check();
      await page
        .getByRole("button", { name: "Continue with this connection" })
        .click();
    }
    await page.goto(base);
    await expect(
      page.locator("[data-renderer-availability=ready]"),
    ).toBeVisible();
    await connect(true);
    await page
      .getByPlaceholder("What experience to build?")
      .fill("Build a lantern");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect.poll(() => requests.length, { timeout: 30_000 }).toBe(3);
    assert.deepEqual(
      canonicalize((await storageSnapshot(page)).project),
      canonicalize(saved),
    );
    await page.reload();
    replyToClosedTab.resolve();
    const resume = page.getByTestId("interrupted-review-resume");
    const reopenWorld = page.getByRole("button", {
      name: "Continue your saved world",
    });
    await expect(resume.or(reopenWorld)).toBeVisible();
    if (await reopenWorld.isVisible()) await reopenWorld.click();
    await expect(resume).toHaveText("Resume build");
    assert.deepEqual(
      canonicalize((await storageSnapshot(page)).project),
      canonicalize(saved),
    );
    await connect(false);
    await resume.click();
    await expect(page.locator(".authoring-activity-latest p")).toHaveText(
      "Scene structure verified. Changes are applied.",
      { timeout: 30_000 },
    );
    await expect(resume).toHaveCount(0);
    assert.deepEqual(requests, [
      "generate",
      "review",
      "review",
      "resume",
      ...(terminal ? [] : ["review"]),
    ]);
    assert.deepEqual(
      canonicalize((await storageSnapshot(page)).project),
      canonicalize(preview),
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(blocked, []);
    return {
      requests,
      savedRevision: saved.revision,
      restoredRevision: preview.revision,
      remainingCalls,
      expiresAt,
    };
  } finally {
    replyToClosedTab.resolve();
    await browser.close();
  }
}

const report = {
  passed: false,
  scope: "deterministic browser authoring review loop with real canvas capture",
  liveModelCalls: 0,
  renderers: {},
  secondCorrection: {},
  partialReview: {},
  failedReview: {},
  signedInJournal: {},
  stagedObjectReview: {},
};
try {
  const failureOnly = process.env.AUTHORING_REVIEW_FAILURE_ONLY;
  const objectInspectionOnly =
    process.env.AUTHORING_REVIEW_OBJECT_INSPECTION_ONLY === "1";
  if (objectInspectionOnly || !failureOnly) {
    report.stagedObjectReview.rejected = await runRenderer("software", {
      inspectObject: true,
      finalVerdict: "revise",
    });
    report.stagedObjectReview.kept = await runRenderer("webgl", {
      inspectObject: true,
      keepVersion: true,
    });
  }
  if (failureOnly === "extended-reopen") {
    report.extendedReopen = await runExtendedReopen();
    report.extendedTerminalReopen = await runExtendedReopen(true);
  } else if (objectInspectionOnly) {
    report.renderers.webgl = await runRenderer("webgl", {
      inspectObject: true,
    });
    report.failedReview.resume = await runRenderer("software", {
      interruptedReviewMode: "resume",
      inspectObject: true,
    });
  } else if (failureOnly === "1" || failureOnly === "draft") {
    report.failedReview.draft = await runRenderer("software", {
      interruptedReviewMode: "draft",
    });
  } else if (failureOnly === "resume") {
    report.failedReview.resume = await runRenderer("software", {
      interruptedReviewMode: "resume",
    });
  } else if (failureOnly === "resume-start-retry") {
    report.failedReview.resumeStartRetry = await runRenderer("software", {
      interruptedReviewMode: "resume-start-retry",
    });
  } else if (failureOnly === "all") {
    report.failedReview.draft = await runRenderer("software", {
      interruptedReviewMode: "draft",
    });
    report.failedReview.resume = await runRenderer("software", {
      interruptedReviewMode: "resume",
    });
    report.failedReview.resumeStartRetry = await runRenderer("software", {
      interruptedReviewMode: "resume-start-retry",
    });
  } else if (failureOnly === "signed-in-baseline-regressions") {
    report.signedInJournal.localOnlyDraft = await runSignedInJournalScenario(
      false,
      false,
      false,
      true,
    );
    report.signedInJournal.exactSnapshotResume =
      await runSignedInJournalScenario(false, true, false, false, true);
  } else if (failureOnly === "signed-in-resume") {
    report.signedInJournal.success = await runSignedInJournalScenario(false);
    report.signedInJournal.conflict = await runSignedInJournalScenario(true);
    report.signedInJournal.localOnlyDraft = await runSignedInJournalScenario(
      false,
      false,
      false,
      true,
    );
    report.signedInJournal.resumedReview = await runSignedInJournalScenario(
      false,
      true,
    );
    report.signedInJournal.exactSnapshotResume =
      await runSignedInJournalScenario(false, true, false, false, true);
    report.signedInJournal.staleResume = await runSignedInJournalScenario(
      false,
      true,
      true,
    );
  } else {
    report.renderers.webgl = await runRenderer("webgl", {
      inspectObject: true,
    });
    report.renderers.software = await runRenderer("software");
    report.secondCorrection.software = await runRenderer("software", {
      twoCorrections: true,
    });
    report.partialReview.software = await runRenderer("software", {
      finalVerdict: "revise",
    });
    report.failedReview.draft = await runRenderer("software", {
      interruptedReviewMode: "draft",
    });
    report.failedReview.resume = await runRenderer("software", {
      interruptedReviewMode: "resume",
      inspectObject: true,
    });
    report.failedReview.resumeStartRetry = await runRenderer("software", {
      interruptedReviewMode: "resume-start-retry",
    });
    report.signedInJournal.success = await runSignedInJournalScenario(false);
    report.signedInJournal.conflict = await runSignedInJournalScenario(true);
    report.signedInJournal.resumedReview = await runSignedInJournalScenario(
      false,
      true,
    );
    report.signedInJournal.staleResume = await runSignedInJournalScenario(
      false,
      true,
      true,
    );
  }
  report.passed = true;
} finally {
  await writeFile(
    `${output}/report.json`,
    `${JSON.stringify(report, null, 2)}\n`,
  );
}
assert.equal(report.passed, true);
console.log(`Authoring review fixture passed: ${output}`);
