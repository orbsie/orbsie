#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { storageSnapshot } from "./lib/browser-storage-snapshot.mjs";
import {
  catalogLiveAccounting,
  catalogLiveCaps,
  catalogLiveSlots,
  catalogLiveUuid,
  confirmedCatalogLiveConfig,
  confirmedCatalogLiveRelease,
  createCatalogLiveGate,
  isolatedCatalogLiveOrigin,
  openCatalogLiveLedger,
  validateCatalogLiveAuthorization,
} from "./lib/catalog-live-budget.mjs";
import {
  catalogFollowUpEvidence,
  catalogLampSwitch,
  openCatalogLiveOffline,
  sameCatalogLiveScene,
  verifyCatalogLiveArchive,
  witnessCatalogMaze,
  witnessCatalogPlanet,
} from "./lib/catalog-live-evidence.mjs";

class Halt extends Error {}
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const diagnosticKey = "orbsie-generation-diagnostics-v1";
const writeJson = (path, value) =>
  writeFile(path, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });

async function boundedJsonFile(path, limit) {
  const bytes = await readFile(path);
  if (bytes.byteLength > limit) throw new Halt("input-file-limit");
  return JSON.parse(bytes.toString("utf8"));
}

async function reconcileAccounting(reportPath, evidencePath, output) {
  const report = await boundedJsonFile(reportPath, 32 * 1024 * 1024);
  const evidence = await boundedJsonFile(evidencePath, 32 * 1024);
  if (
    report.schemaVersion !== "orbsie.catalog-live-report/v1" ||
    evidence.schemaVersion !== "orbsie.catalog-live-accounting/v1" ||
    evidence.authorizationId !== report.authorizationId ||
    evidence.sourceCommit !== report.sourceCommit ||
    !Array.isArray(evidence.requests) ||
    evidence.requests.length > 4 ||
    !Array.isArray(report.results) ||
    report.results.length > 4
  )
    throw new Halt("accounting-evidence-mismatch");
  const requests = new Map();
  const reservedIds = new Set(
    report.results.map(({ request }) => request?.requestId).filter(Boolean),
  );
  for (const item of evidence.requests) {
    if (
      !catalogLiveUuid.test(item?.requestId ?? "") ||
      requests.has(item.requestId) ||
      !reservedIds.has(item.requestId)
    )
      throw new Halt("accounting-request-id-mismatch");
    requests.set(item.requestId, item);
  }
  for (const result of report.results) {
    if (!result.request) continue;
    result.accounting = catalogLiveAccounting(
      result.request,
      requests.get(result.request.requestId),
    );
  }
  const admitted = report.results.filter(({ request }) => request);
  const status = admitted.some(
    ({ accounting }) => accounting.status === "violated",
  )
    ? "violated"
    : admitted.length &&
        admitted.every(({ accounting }) => accounting.status === "verified")
      ? "verified"
      : "unverified";
  report.accounting = {
    status,
    chargedProviderRequests: admitted.reduce(
      (sum, item) => sum + item.accounting.chargedProviderRequests,
      0,
    ),
    ...(status === "verified" && {
      actualProviderRequests: admitted.reduce(
        (sum, item) => sum + item.accounting.actualProviderRequests,
        0,
      ),
    }),
  };
  await writeFile(output, JSON.stringify(report, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  if (status !== "verified") process.exitCode = 1;
}

async function live() {
  const [dest] = process.argv.slice(2);
  const origin = isolatedCatalogLiveOrigin(process.env.TEST_URL);
  const ledgerPath = process.env.ORBSIE_CATALOG_LIVE_LEDGER;
  const authorizationPath = process.env.ORBSIE_CATALOG_LIVE_AUTHORIZATION;
  if (
    process.env.ORBSIE_CATALOG_LIVE_E2E !== "1" ||
    process.argv.length !== 3 ||
    !dest ||
    !origin ||
    !ledgerPath ||
    !authorizationPath ||
    !isAbsolute(authorizationPath)
  )
    throw new Halt("live-opt-in-and-authorization-required");

  const authorization = validateCatalogLiveAuthorization(
    await boundedJsonFile(authorizationPath, 16 * 1024),
    { origin, ledgerPath },
  );
  const directory = resolve(dest);
  await mkdir(directory, { mode: 0o700 });
  const save = (value) => writeJson(join(directory, "report.json"), value);
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const report = {
    schemaVersion: "orbsie.catalog-live-report/v1",
    authorizationId: authorization.authorizationId,
    sourceCommit: authorization.sourceCommit,
    origin,
    catalogVersion: authorization.catalogVersion,
    catalogReleaseSha256: authorization.catalogReleaseSha256,
    playerSourceSha256: authorization.playerSourceSha256,
    caps: catalogLiveCaps,
    plans: catalogLiveSlots.map(({ id, journey, phase, prompt, rubric }) => ({
      id,
      journey,
      phase,
      prompt,
      benchmarkCaseId: rubric.id,
      requiredRoles: rubric.requiredRoles,
      observableInteractions: rubric.observableInteractions,
      followUp: rubric.followUp,
      aestheticReview: rubric.aestheticReview,
    })),
    results: [],
    status: "initializing",
    blockedGenerationRequests: 0,
    accounting: { status: "unverified", chargedProviderRequests: 0 },
  };
  let ledger, browser, gate;
  const url = (path) => new URL(path, origin).href;
  const generateURL = url("/api/generate");
  const assertNoBypass = (bytes) => {
    if (bypass && Buffer.from(bytes).includes(bypass))
      throw new Halt("automation-secret-in-capture");
  };
  const privateHeaders = bypass ? { "x-vercel-protection-bypass": bypass } : {};
  const requestOptions = {
    maxRedirects: 0,
    maxRetries: 0,
    timeout: 15_000,
    headers: privateHeaders,
  };
  const contexts = new Set();
  const samples = new Map();

  async function verifyRelease(context) {
    const releaseResponse = await context.request.post(
      url("/api/catalog/search"),
      {
        ...requestOptions,
        headers: { ...privateHeaders, Origin: origin },
        data: {
          query: "",
          limit: authorization.catalogPins.length,
          browse: { include: authorization.catalogPins.map(({ id }) => id) },
        },
      },
    );
    if (
      !releaseResponse.ok() ||
      !confirmedCatalogLiveRelease(await releaseResponse.json(), authorization)
    )
      throw new Halt("catalog-release-pin-mismatch");
  }

  async function openContext(requiredPrompts) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 840 },
      acceptDownloads: true,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    contexts.add(context);
    await context.addInitScript(
      ({ generateURL }) => {
        window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
        const request = window.fetch.bind(window);
        window.fetch = (input, init) => {
          const requested =
            input instanceof Request ? input.url : String(input);
          const next = new URL(requested, location.href);
          return request(
            input,
            next.href === generateURL ? { ...init, redirect: "error" } : init,
          );
        };
      },
      { generateURL },
    );
    await context.route("**/*", async (route) => {
      const request = route.request();
      const parsed = new URL(request.url());
      let body;
      if (parsed.href === generateURL && request.method() === "POST") {
        try {
          body = request.postDataJSON();
        } catch {}
      }
      const admission = await gate.check({
        url: request.url(),
        method: request.method(),
        headers: request.headers(),
        body,
        context,
      });
      if (admission.kind === "halt") {
        report.blockedGenerationRequests++;
        return route.abort();
      }
      if (admission.kind === "blocked") return route.abort();
      if (admission.kind === "send") {
        if (gate.poisoned) return route.abort();
        return route.continue(
          bypass
            ? {
                headers: { ...request.headers(), ...privateHeaders },
              }
            : undefined,
        );
      }
      if (
        bypass &&
        request.method() === "GET" &&
        /^\/(?:assets|models|materials|player|modeling|api\/generated-models)(?:\/|$)/.test(
          parsed.pathname,
        )
      ) {
        try {
          const response = await route.fetch({
            ...requestOptions,
            headers: { ...request.headers(), ...privateHeaders },
          });
          try {
            if (response.status() >= 300 && response.status() < 400)
              return await route.abort();
            return await route.fulfill({ response });
          } finally {
            await response.dispose();
          }
        } catch {
          return route.abort().catch(() => {});
        }
      }
      return route.continue();
    });

    const configResponse = await context.request.get(url("/api/config"), {
      ...requestOptions,
      headers: {
        ...privateHeaders,
        ...(bypass && { "x-vercel-set-bypass-cookie": "true" }),
      },
    });
    const config = configResponse.ok() ? await configResponse.json() : null;
    if (!confirmedCatalogLiveConfig(config))
      throw new Halt("staging-config-mismatch");
    const sourceResponse = await context.request.get(
      url("/player/source.json"),
      requestOptions,
    );
    if (!sourceResponse.ok()) throw new Halt("source-build-pin-unavailable");
    const source = await sourceResponse.body();
    if (
      source.byteLength > 8 * 1024 * 1024 ||
      hash(source) !== authorization.playerSourceSha256
    )
      throw new Halt("source-build-pin-mismatch");

    await verifyRelease(context);
    const trial = await context.request.get(url("/api/trial"), requestOptions);
    const allowance = trial.ok() ? await trial.json() : null;
    if (
      allowance?.enabled !== true ||
      !Number.isSafeInteger(allowance.remaining) ||
      allowance.remaining < requiredPrompts
    )
      throw new Halt("sponsored-capacity-unavailable");
    report.preflight = {
      confirmed: true,
      catalogPins: authorization.catalogPins,
      sponsoredRemainingBefore:
        report.preflight?.sponsoredRemainingBefore ?? allowance.remaining,
    };
    return context;
  }

  async function readProject(page) {
    return (await storageSnapshot(page)).project;
  }

  async function terminalFor(page, runId) {
    return page.evaluate(
      ({ diagnosticKey, runId }) => {
        try {
          const entry = JSON.parse(
            localStorage.getItem(diagnosticKey) ?? "{}",
          ).entries?.find(
            (candidate) =>
              candidate.kind === "generation" &&
              candidate.runId === runId &&
              candidate.terminal,
          );
          return entry?.terminal?.reason ?? null;
        } catch {
          return null;
        }
      },
      { diagnosticKey, runId },
    );
  }

  async function submit(slot, sample) {
    if (gate.poisoned) throw new Halt("generation-disabled-after-violation");
    if (Date.now() >= Date.parse(authorization.expiresAt))
      throw new Halt("catalog-live-authorization-expired");
    const { page, context } = sample;
    const previous = sample.project;
    await verifyRelease(context);
    const result = { id: slot.id, status: "pending" };
    report.results.push(result);
    await page.locator("#prompt").fill(slot.prompt);
    const interrupted = Promise.withResolvers();
    const begin = performance.now();
    gate.arm({
      slot,
      previous,
      context,
      fail: (reason) => interrupted.reject(new Halt(reason)),
      reserved(entry) {
        result.request = entry;
        result.accounting = catalogLiveAccounting(entry);
        report.accounting.chargedProviderRequests = entry.reservedTotal;
      },
    });
    try {
      const [response] = await Promise.all([
        Promise.race([
          interrupted.promise,
          page.waitForResponse(
            (candidate) =>
              candidate.url() === generateURL &&
              candidate.request().method() === "POST",
            { timeout: 310_000 },
          ),
        ]),
        page
          .getByRole("button", {
            name: previous ? /^(?:Change this|Send)$/ : "Create",
            exact: true,
          })
          .click(),
      ]);
      if (!result.request) throw new Halt("missing-generation-reservation");
      result.httpStatus = response.status();
      result.headersMs = Math.round(performance.now() - begin);
      const requestId = response.headers()["x-orbsie-request-id"];
      if (catalogLiveUuid.test(requestId ?? ""))
        result.request.requestId = requestId;
      let terminal;
      await expect
        .poll(
          async () => {
            terminal = await terminalFor(page, result.request.runId);
            return terminal;
          },
          {
            timeout: response.ok() ? 310_000 : 15_000,
            intervals: [250, 500, 1000],
          },
        )
        .toBeTruthy();
      result.transport = terminal;
      if (!response.ok() || terminal !== "completed") {
        result.status = "generation-failed";
        return result;
      }
      let saved;
      await expect
        .poll(
          async () => {
            saved = await readProject(page);
            return (
              saved?.id === result.request.projectId &&
              saved.revision > (previous?.revision ?? 0) &&
              saved.entities.length > 0
            );
          },
          { timeout: 25_000 },
        )
        .toBe(true);
      const projectBytes = Buffer.from(JSON.stringify(saved, null, 2) + "\n");
      assertNoBypass(projectBytes);
      const sceneFile = slot.id + "-scene.json";
      await writeFile(join(directory, sceneFile), projectBytes, {
        mode: 0o600,
      });
      const sessionId = new URL(page.url()).searchParams.get("session");
      result.scene = {
        path: sceneFile,
        sha256: hash(projectBytes),
        projectId: saved.id,
        revision: saved.revision,
        entityCount: saved.entities.length,
        sessionId: sessionId || undefined,
      };
      sample.project = saved;
      result.status = "scene-saved";
      await page
        .screenshot({
          path: join(directory, slot.id + "-editor.png"),
          timeout: 10_000,
        })
        .catch(() => {});
      return result;
    } catch (error) {
      if (error instanceof Halt || !result.request)
        throw error instanceof Halt
          ? error
          : new Halt("submission-not-observed");
      result.status = "unknown-after-reservation";
      // Close the actual browser context on this path. The reservation is kept
      // even if local or remote cancellation cannot be independently observed.
      await context.close().catch(() => {});
      contexts.delete(context);
      sample.closed = true;
      return result;
    } finally {
      gate.disarm();
      result.elapsedMs = Math.round(performance.now() - begin);
      await save(report);
    }
  }

  async function exportSaved(page, project, result) {
    const share = page.getByRole("button", { name: "Share Orb", exact: true });
    await share.click({ timeout: 12_000 });
    try {
      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 60_000 }),
        page
          .getByRole("button", { name: /^Download your world/ })
          .click({ timeout: 10_000 }),
      ]);
      const bytes = await readFile(await download.path());
      assertNoBypass(bytes);
      const verified = verifyCatalogLiveArchive(bytes, project);
      for (const file of Object.values(verified.files)) assertNoBypass(file);
      const archive = result.id + "-world.zip";
      await writeFile(join(directory, archive), bytes, { mode: 0o600 });
      result.export = {
        archive,
        sha256: verified.sha256,
        exactAssets: verified.exactAssets,
        generatedModelHashes: verified.generatedModelHashes,
        extractedBytes: verified.extractedBytes,
      };
      return verified.files;
    } finally {
      await page
        .getByRole("button", { name: "Close dialog", exact: true })
        .click({ timeout: 4000 })
        .catch(() => {});
    }
  }

  async function playback(page, slot, project, offline) {
    const prefix = slot.id + (offline ? "-offline" : "-editor");
    if (!offline)
      await page
        .getByRole("button", {
          name: /^Play(?: first section| newer version)?$/,
        })
        .click({ timeout: 10_000 });
    try {
      const result =
        slot.journey === "maze"
          ? await witnessCatalogMaze(page, project, offline)
          : await witnessCatalogPlanet(
              page,
              project,
              directory,
              prefix,
              offline,
            );
      await page
        .screenshot({
          path: join(directory, prefix + "-play.png"),
          timeout: 10_000,
        })
        .catch(() => {});
      return result;
    } finally {
      if (!offline)
        await page
          .getByRole("button", { name: "Edit", exact: true })
          .click({ timeout: 6000 })
          .catch(() => {});
    }
  }

  async function witness(slot, sample, result, before) {
    const { project, page } = sample;
    if (!project || result.status !== "scene-saved") return;
    if (before) result.edit = catalogFollowUpEvidence(slot, before, project);
    try {
      await page.reload({ timeout: 25_000 });
      await page
        .getByRole("button", { name: "Show objects", exact: true })
        .waitFor({ timeout: 25_000 });
      result.reload = sameCatalogLiveScene(project, await readProject(page));
    } catch {
      result.reload = false;
    }
    try {
      result.editor = await playback(page, slot, project, false);
    } catch {
      result.editor = {
        passed: false,
        reason: "audio-or-visual-playtest-incomplete",
      };
    }
    try {
      const files = await exportSaved(page, project, result);
      const offline = await openCatalogLiveOffline(browser, files);
      try {
        result.offline = await playback(offline.page, slot, project, true);
        result.offline.externalRequests = offline.external;
        if (offline.external.length) result.offline.passed = false;
      } finally {
        await offline.close();
      }
    } catch (error) {
      if (error instanceof Halt) throw error;
      result.offline ??= {
        passed: false,
        reason: "export-or-offline-playback-incomplete",
      };
    }
    result.status =
      result.reload &&
      result.editor.passed &&
      result.offline?.passed &&
      result.export?.exactAssets.length > 0 &&
      result.edit?.status !== "scope-regression"
        ? "captured-needs-review"
        : "acceptance-incomplete";
    await save(report);
  }

  try {
    ledger = await openCatalogLiveLedger(ledgerPath, authorization);
    gate = createCatalogLiveGate(origin, ledger);
    browser = await chromium.launch({
      args: [
        "--no-sandbox",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
    });
    for (const slot of catalogLiveSlots) {
      if (gate.poisoned) throw new Halt("unapproved-generation-request");
      let sample = samples.get(slot.journey);
      if (slot.phase === "create") {
        const context = await openContext(slot.journey === "maze" ? 4 : 3);
        const page = await context.newPage();
        await page.goto(origin, { timeout: 30_000 });
        if (new URL(page.url()).origin !== origin)
          throw new Halt("wrong-editor-origin");
        await page
          .locator("[data-renderer-availability=ready]")
          .waitFor({ timeout: 35_000 });
        sample = { page, context };
        samples.set(slot.journey, sample);
      } else if (!sample?.project || sample.closed) {
        report.results.push({ id: slot.id, status: "skipped-no-saved-source" });
        continue;
      }
      const before = sample.project;
      if (
        slot.phase === "edit" &&
        (!before?.game ||
          (slot.journey === "prince" &&
            (before.game.controller?.type !== "planet" ||
              !catalogLampSwitch(before))))
      ) {
        report.results.push({
          id: slot.id,
          status: "skipped-no-playable-baseline",
        });
        continue;
      }
      const result = await submit(slot, sample);
      await witness(slot, sample, result, before);
    }
    if (gate.poisoned) throw new Halt("unapproved-generation-request");
    report.status = report.results.every(
      ({ status }) => status === "captured-needs-review",
    )
      ? "captured-needs-review"
      : "acceptance-incomplete";
    if (report.status === "acceptance-incomplete") process.exitCode = 1;
  } catch (error) {
    report.status = "halted";
    report.failure =
      error instanceof Halt ? error.message : "browser-or-ledger-failure";
    process.exitCode = 2;
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    await browser?.close().catch(() => {});
    await ledger?.close().catch(() => {});
    await save(report);
    console.log(
      JSON.stringify({
        status: report.status,
        directory,
        reservedProviderRequests: report.accounting.chargedProviderRequests,
      }),
    );
  }
}

try {
  if (process.argv[2] === "--accounting" && process.argv.length === 6)
    await reconcileAccounting(...process.argv.slice(3));
  else await live();
} catch (error) {
  console.error(
    error instanceof Halt ? error.message : "catalog-live-invocation-rejected",
  );
  process.exitCode = 2;
}
