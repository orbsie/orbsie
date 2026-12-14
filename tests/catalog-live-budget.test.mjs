import { createHash, randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import {
  catalogLiveAccounting,
  catalogLiveCaps,
  catalogLiveConfig,
  catalogLiveRequestKind,
  catalogLiveRequestMatches,
  catalogLiveSlots,
  confirmedCatalogLiveConfig,
  confirmedCatalogLiveRelease,
  createCatalogLiveGate,
  isolatedCatalogLiveOrigin,
  openCatalogLiveLedger,
  validateCatalogLiveAuthorization,
} from "../scripts/lib/catalog-live-budget.mjs";
import { verifyCatalogLiveArchive } from "../scripts/lib/catalog-live-evidence.mjs";

const origin = "https://catalog-check-fixture.vercel.app";
const now = Date.parse("2026-12-14T02:00:00.000Z");
const pin = { id: "fixture.model", sha256: "a".repeat(64) };
const authorizationFixture = (overrides = {}) => ({
  schemaVersion: "orbsie.catalog-live-authorization/v1",
  authorizationId: randomUUID(),
  deploymentOrigin: origin,
  sourceCommit: "e".repeat(40),
  playerSourceSha256: "b".repeat(64),
  catalogVersion: "fixture-catalog-1",
  catalogReleaseSha256: "c".repeat(64),
  catalogPins: [pin],
  slots: catalogLiveSlots.map(({ id }) => id),
  caps: { ...catalogLiveCaps },
  ledgerPath: "/tmp/catalog-live-fixture.jsonl",
  expiresAt: new Date(now + 60_000).toISOString(),
  ...overrides,
});
const browserContext = {};
const requestFixture = (slot = catalogLiveSlots[0]) => ({
  url: origin + "/api/generate",
  method: "POST",
  context: browserContext,
  headers: {
    "x-orbsie-client-run-id": randomUUID(),
    "x-orbsie-catalog-playback": "1",
    "x-orbsie-editor-scene-stream": "1",
    "x-orbsie-catalog-runtime-profile": "orbsie.catalog-articulation/v1",
    "x-orbsie-catalog-material-profile": "orbsie.catalog-surface/v1",
    "x-orbsie-catalog-detail-family": "orbsie.catalog-detail-family/v1",
  },
  body: {
    prompt: slot.prompt,
    provider: "free",
    key: "",
    model: "",
    authoringReview: false,
    project: { id: randomUUID(), revision: 0, entities: [], groups: [] },
  },
});
const planFixture = () => ({
  slot: catalogLiveSlots[0],
  context: browserContext,
  fail: vi.fn(),
  reserved: vi.fn(),
});

describe("catalog live authorization", () => {
  it("pins the four original prompt slots and exact inference caps", () => {
    const authorization = authorizationFixture();
    expect(catalogLiveSlots.map(({ id }) => id)).toEqual([
      "maze-create",
      "prince-create",
      "maze-edit",
      "prince-edit",
    ]);
    expect(catalogLiveSlots[1].prompt).toBe(
      "build the littler prince world, with him turning on and off the lights. make it very detailed.",
    );
    expect(
      validateCatalogLiveAuthorization(authorization, {
        origin,
        now,
        ledgerPath: authorization.ledgerPath,
      }),
    ).toBe(authorization);
    for (const change of [
      { expiresAt: new Date(now).toISOString() },
      { expiresAt: new Date(now + 86_400_001).toISOString() },
      { slots: authorization.slots.toReversed() },
      { caps: { ...catalogLiveCaps, providerRequests: 17 } },
      { ledgerPath: "/tmp/different-ledger.jsonl" },
      { catalogPins: [pin, pin] },
      { unexplained: true },
    ]) {
      expect(() =>
        validateCatalogLiveAuthorization(
          { ...authorization, ...change },
          {
            origin,
            now,
            ledgerPath: authorization.ledgerPath,
          },
        ),
      ).toThrow("catalog-live-authorization-mismatch");
    }
  });

  it("requires the isolated deployment URL and exact effective server caps", () => {
    expect(isolatedCatalogLiveOrigin(origin + "/")).toBe(origin);
    for (const invalid of [
      origin,
      origin + "/?staging=1",
      "https://orbsie.com/",
      "http://catalog-check-fixture.vercel.app/",
      origin.replace("://", "://user@") + "/",
    ]) {
      expect(isolatedCatalogLiveOrigin(invalid)).toBeUndefined();
    }
    expect(confirmedCatalogLiveConfig(catalogLiveConfig)).toBe(true);
    for (const config of [
      { catalogLookupRounds: 0 },
      { generationMaxTokens: 16385 },
      { freeGenerationProvider: "openrouter" },
      { freeGenerationReasoningEffort: "medium" },
      { authoringReview: true },
      { generationContinuations: true },
    ]) {
      expect(
        confirmedCatalogLiveConfig({ ...catalogLiveConfig, ...config }),
      ).toBe(false);
    }
  });

  it("checks both the exact catalog release and the pinned asset bytes", () => {
    const authorization = authorizationFixture();
    const release = {
      version: authorization.catalogVersion,
      releaseSha256: authorization.catalogReleaseSha256,
      entries: [pin],
    };
    expect(confirmedCatalogLiveRelease(release, authorization)).toBe(true);
    expect(
      confirmedCatalogLiveRelease(
        { ...release, entries: [{ ...pin, sha256: "f".repeat(64) }] },
        authorization,
      ),
    ).toBe(false);
    expect(
      confirmedCatalogLiveRelease(
        { ...release, releaseSha256: undefined },
        authorization,
      ),
    ).toBe(false);
  });
});

describe("one-shot catalog live request gate", () => {
  it("blocks aliases, provider endpoints, and cross-origin generation", () => {
    for (const url of [
      origin + "/api/generate?retry=1",
      origin + "/api/generate/review",
      origin + "/api/review",
      origin + "/api/provider-session",
      origin + "/api/%67enerate",
      origin + "/api/chatgpt",
      "https://external-fixture.vercel.app/api/generate",
    ]) {
      expect(catalogLiveRequestKind({ url, method: "POST" }, origin)).toBe(
        "forbidden-generation",
      );
    }
    expect(
      catalogLiveRequestKind(
        { url: "https://asset-fixture.vercel.app/model.glb", method: "GET" },
        origin,
      ),
    ).toBe("blocked");
    expect(
      catalogLiveRequestKind(
        { url: origin + "/api/catalog/search", method: "POST" },
        origin,
      ),
    ).toBe("read");
    expect(
      catalogLiveRequestKind(
        { url: origin + "/api/share", method: "POST" },
        origin,
      ),
    ).toBe("blocked");
  });

  it("fails closed before reserving for unarmed, altered, or non-native requests", async () => {
    const variants = [
      { arm: false },
      {
        arm: true,
        change: (request) => {
          request.context = {};
        },
      },
      {
        arm: true,
        change: ({ headers }) => {
          delete headers["x-orbsie-catalog-detail-family"];
        },
      },
      {
        arm: true,
        change: ({ body }) => {
          body.prompt += " another request";
        },
      },
      {
        arm: true,
        change: ({ body }) => {
          body.authoringReview = true;
        },
      },
      {
        arm: true,
        change: ({ body }) => {
          body.authoringResume = {};
        },
      },
      {
        arm: true,
        change: ({ body }) => {
          body.reviewImage = {};
        },
      },
      {
        arm: true,
        change: ({ body }) => {
          body.project.entities = [{ id: "seed" }];
        },
      },
    ];
    for (const variant of variants) {
      const reserve = vi.fn();
      const gate = createCatalogLiveGate(origin, { reserve });
      const request = requestFixture();
      if (variant.arm) gate.arm(planFixture());
      variant.change?.(request);
      expect(await gate.check(request)).toEqual({ kind: "halt" });
      expect(gate.poisoned).toBe(true);
      expect(reserve).not.toHaveBeenCalled();
    }
  });

  it("binds the edit to the exact saved scene and accepts native compact geometry", () => {
    const slot = catalogLiveSlots[2];
    const request = requestFixture(slot);
    const previous = {
      ...request.body.project,
      revision: 2,
      entities: [
        {
          id: "exit",
          geometry: { kind: "box" },
          geometrySourceId: "gate",
          materialRole: undefined,
        },
      ],
      game: { controller: { type: "grid" } },
    };
    request.body.project = {
      ...previous,
      entities: [{ id: "exit", geometrySourceId: "gate" }],
    };
    request.body.reviewImage = {
      projectId: previous.id,
      revision: 2,
      renderer: "webgl",
      width: 100,
      height: 100,
      image: "data:image/png;base64,AAAA",
    };
    expect(
      catalogLiveRequestMatches(request.body, request.headers, slot, previous),
    ).toBe(true);
    request.body.reviewImage.revision = 1;
    expect(
      catalogLiveRequestMatches(request.body, request.headers, slot, previous),
    ).toBe(false);
    request.body.reviewImage.revision = 2;
    request.body.project.entities[0].id = "wrong";
    expect(
      catalogLiveRequestMatches(request.body, request.headers, slot, previous),
    ).toBe(false);
  });

  it("reserves before forwarding and poisons an in-flight admission on a duplicate request", async () => {
    const reservation = Promise.withResolvers();
    const reserve = vi.fn(() => reservation.promise);
    const gate = createCatalogLiveGate(origin, { reserve });
    const plan = planFixture();
    const request = requestFixture();
    gate.arm(plan);
    const first = gate.check(request);
    expect(reserve).toHaveBeenCalledOnce();
    expect(plan.reserved).not.toHaveBeenCalled();
    expect(await gate.check(request)).toEqual({ kind: "halt" });
    expect(plan.fail).toHaveBeenCalledWith("unapproved-generation-request");
    const entry = { reservedProviderRequests: 4 };
    reservation.resolve(entry);
    expect(await first).toEqual({ kind: "halt" });
    expect(plan.reserved).toHaveBeenCalledWith(entry);
    expect(reserve).toHaveBeenCalledOnce();
  });

  it("persists at most four reservations and refuses to consume the ledger twice", async () => {
    const folder = await mkdtemp(join(tmpdir(), "catalog-live-ledger-"));
    const path = join(folder, "calls.jsonl");
    const authorization = authorizationFixture({
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      ledgerPath: path,
    });
    const ledger = await openCatalogLiveLedger(path, authorization);
    try {
      const reserve = (slot) =>
        ledger.reserve(slot, {
          runId: randomUUID(),
          projectId: randomUUID(),
        });
      for (const slot of catalogLiveSlots) await reserve(slot);
      await expect(reserve(catalogLiveSlots[0])).rejects.toThrow(
        "reservation-denied",
      );
      await expect(
        openCatalogLiveLedger(path, authorization),
      ).rejects.toMatchObject({ code: "EEXIST" });
      const lines = (await readFile(path, "utf8"))
        .trim()
        .split("\n")
        .map(JSON.parse);
      expect(lines.map(({ reservedTotal }) => reservedTotal)).toEqual([
        4, 8, 12, 16,
      ]);
      expect(
        lines.every(
          ({ authorizationId }) =>
            authorizationId === authorization.authorizationId,
        ),
      ).toBe(true);
    } finally {
      await ledger.close();
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("catalog live evidence", () => {
  it("charges the reservation for unknowns and verifies only admitted lookup rounds", () => {
    const entry = { requestId: randomUUID(), reservedProviderRequests: 4 };
    const attempts = Array.from({ length: 4 }, (_, index) => ({
      round: index + 1,
      kind: index === 0 ? "initial" : "catalog-lookup",
      maxOutputTokens: 16384,
      outputTokens: 128,
    }));
    const evidence = {
      requestId: entry.requestId,
      provider: "openai",
      model: "gpt-6-astra",
      reasoningEffort: "low",
      attempts,
    };
    expect(catalogLiveAccounting(entry)).toEqual({
      status: "unverified",
      chargedProviderRequests: 4,
    });
    expect(catalogLiveAccounting(entry, evidence)).toMatchObject({
      status: "verified",
      actualProviderRequests: 4,
      catalogLookupRounds: 3,
    });
    for (const change of [
      { model: "other" },
      { attempts: [...attempts, attempts[3]] },
      { attempts: [{ ...attempts[0], kind: "retry" }] },
      { attempts: [{ ...attempts[0], maxOutputTokens: 16385 }] },
    ]) {
      expect(catalogLiveAccounting(entry, { ...evidence, ...change })).toEqual({
        status: "violated",
        chargedProviderRequests: 4,
      });
    }
  });

  it("checks the exact saved revision and every referenced model and license byte", () => {
    const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
    const bytes = strToU8("model-fixture");
    const license = strToU8("license-fixture");
    const project = {
      revision: 1,
      environment: { fog: undefined },
      entities: [
        { geometry: { kind: "asset", assetId: pin.id } },
        {
          geometry: {
            kind: "generated",
            model: { sha256: sha(bytes), bytes: bytes.length },
          },
        },
      ],
    };
    const modelPath = "models/catalog/fixture.glb";
    const generatedPath = `models/generated/${sha(bytes)}.glb`;
    const licensePath = "assets/catalog/license.txt";
    const bundle = {
      "index.html": strToU8("<canvas></canvas>"),
      "runtime.js": strToU8(""),
      "project.json": strToU8(JSON.stringify(project)),
      "assets/catalog/used-assets.json": strToU8(
        JSON.stringify({
          assets: [
            {
              id: pin.id,
              sourceId: "fixture",
              sha256: sha(bytes),
              sizeBytes: bytes.length,
              path: "/" + modelPath,
            },
          ],
          sources: [
            {
              sourceId: "fixture",
              authorAttribution: "Fixture",
              license: { textFile: licensePath, textSha256: sha(license) },
            },
          ],
        }),
      ),
      [modelPath]: bytes,
      [generatedPath]: bytes,
      [licensePath]: license,
    };
    expect(verifyCatalogLiveArchive(zipSync(bundle), project)).toMatchObject({
      exactAssets: [
        { id: pin.id, sha256: sha(bytes), licenseSha256: sha(license) },
      ],
      generatedModelHashes: [sha(bytes)],
    });
    for (const path of [modelPath, generatedPath, licensePath]) {
      expect(() =>
        verifyCatalogLiveArchive(
          zipSync({ ...bundle, [path]: strToU8("changed") }),
          project,
        ),
      ).toThrow("hash-mismatch");
    }
    expect(() =>
      verifyCatalogLiveArchive(zipSync(bundle), { ...project, revision: 2 }),
    ).toThrow("revision-mismatch");
  });
});
