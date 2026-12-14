import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { creationCases } from "./game-delight-live-budget.mjs";

const benchmark = JSON.parse(
  readFileSync(
    new URL(
      "../../tests/fixtures/catalog/quality-benchmark-v1.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const maze = benchmark.fixed.find(({ id }) => id === "game-01-maze");
const prince = benchmark.fixed.find(
  ({ id }) => id === "world-01-prince-night-switch",
);
const originalPrince = creationCases.find(
  ({ id }) => id === "little-prince",
).prompt;

export const catalogLiveSlots = Object.freeze(
  [
    {
      id: "maze-create",
      journey: "maze",
      phase: "create",
      prompt: maze.prompt,
      rubric: maze,
    },
    {
      id: "prince-create",
      journey: "prince",
      phase: "create",
      prompt: originalPrince,
      rubric: prince,
    },
    {
      id: "maze-edit",
      journey: "maze",
      phase: "edit",
      prompt: maze.followUp.request,
      rubric: maze,
    },
    {
      id: "prince-edit",
      journey: "prince",
      phase: "edit",
      prompt: prince.followUp.request,
      rubric: prince,
    },
  ].map(Object.freeze),
);
export const catalogLiveCaps = Object.freeze({
  browserRequests: 4,
  providerRequests: 16,
  providerRequestsPerSlot: 4,
  catalogLookupRounds: 3,
  generationMaxTokens: 16384,
});
export const catalogLiveConfig = Object.freeze({
  freeGenerationProvider: "openai",
  freeGenerationModel: "gpt-6-astra",
  freeGenerationReasoningEffort: "low",
  generationMaxTokens: catalogLiveCaps.generationMaxTokens,
  catalogLookupRounds: catalogLiveCaps.catalogLookupRounds,
  authoringReview: false,
  authoringPlan: true,
  generationContinuations: false,
});

const sha = /^[0-9a-f]{64}$/;
const gitSha = /^[0-9a-f]{40}$/;
const releaseVersion = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const idPattern = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/;
export const catalogLiveUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const authorizedFields = new Set([
  "schemaVersion",
  "authorizationId",
  "deploymentOrigin",
  "sourceCommit",
  "playerSourceSha256",
  "catalogVersion",
  "catalogReleaseSha256",
  "catalogPins",
  "slots",
  "caps",
  "ledgerPath",
  "expiresAt",
]);
const browserHeaders = Object.freeze({
  "x-orbsie-catalog-playback": "1",
  "x-orbsie-editor-scene-stream": "1",
  "x-orbsie-catalog-runtime-profile": "orbsie.catalog-articulation/v1",
  "x-orbsie-catalog-material-profile": "orbsie.catalog-surface/v1",
  "x-orbsie-catalog-detail-family": "orbsie.catalog-detail-family/v1",
});
const readOnlyPosts = new Set([
  "/api/catalog/search",
  "/api/catalog/playback",
  "/api/catalog/provenance",
]);

export function isolatedCatalogLiveOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  return url.protocol === "https:" &&
    !url.port &&
    /^[a-z0-9][a-z0-9-]+\.vercel\.app$/.test(url.hostname) &&
    value === url.origin + "/"
    ? url.origin
    : undefined;
}

export function validateCatalogLiveAuthorization(
  value,
  { origin, ledgerPath, now = Date.now() },
) {
  const expires = Date.parse(value?.expiresAt);
  const pins = value?.catalogPins;
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== authorizedFields.size ||
    Object.keys(value).some((key) => !authorizedFields.has(key)) ||
    value.schemaVersion !== "orbsie.catalog-live-authorization/v1" ||
    !catalogLiveUuid.test(value.authorizationId ?? "") ||
    !origin ||
    value.deploymentOrigin !== origin ||
    !gitSha.test(value.sourceCommit ?? "") ||
    !sha.test(value.playerSourceSha256 ?? "") ||
    !releaseVersion.test(value.catalogVersion ?? "") ||
    !sha.test(value.catalogReleaseSha256 ?? "") ||
    typeof ledgerPath !== "string" ||
    !isAbsolute(ledgerPath) ||
    ledgerPath !== resolve(ledgerPath) ||
    value.ledgerPath !== ledgerPath ||
    !Number.isFinite(expires) ||
    expires <= now ||
    expires - now > 24 * 60 * 60 * 1000 ||
    !Array.isArray(value.slots) ||
    value.slots.length !== catalogLiveSlots.length ||
    catalogLiveSlots.some(({ id }, index) => value.slots[index] !== id) ||
    Object.keys(value.caps ?? {}).length !==
      Object.keys(catalogLiveCaps).length ||
    Object.entries(catalogLiveCaps).some(
      ([key, cap]) => value.caps?.[key] !== cap,
    ) ||
    !Array.isArray(pins) ||
    pins.length < 1 ||
    pins.length > 12 ||
    pins.some(
      (pin) =>
        !pin ||
        Object.keys(pin).length !== 2 ||
        typeof pin.id !== "string" ||
        pin.id.length > 120 ||
        !idPattern.test(pin.id) ||
        !sha.test(pin.sha256 ?? ""),
    ) ||
    new Set(pins.map(({ id }) => id)).size !== pins.length
  )
    throw new Error("catalog-live-authorization-mismatch");
  return value;
}

export function confirmedCatalogLiveConfig(value) {
  return (
    Object.entries(catalogLiveConfig).every(
      ([key, expected]) => value?.[key] === expected,
    ) &&
    value?.authoringCheckpoints !== true &&
    value?.extendedAuthoring !== true &&
    value?.durableBackgroundReview !== true &&
    value?.chatgptGeneration !== true &&
    value?.chatgptHosted !== true
  );
}

export function confirmedCatalogLiveRelease(value, authorization) {
  return (
    value?.version === authorization.catalogVersion &&
    value?.releaseSha256 === authorization.catalogReleaseSha256 &&
    Array.isArray(value.entries) &&
    value.entries.length === authorization.catalogPins.length &&
    authorization.catalogPins.every(
      ({ id, sha256 }) =>
        value.entries.filter(
          (entry) => entry?.id === id && entry.sha256 === sha256,
        ).length === 1,
    )
  );
}

const generationPath =
  /^\/api\/(?:generate|review|chatgpt|provider-session|trial\/reset-recent)(?:\/|$)/i;
export function catalogLiveRequestKind({ url, method }, origin) {
  let parsed, path;
  try {
    parsed = new URL(url);
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return "blocked";
  }
  if (parsed.origin !== origin)
    return generationPath.test(path) ? "forbidden-generation" : "blocked";
  if (
    path === "/api/generate" &&
    method === "POST" &&
    parsed.href === origin + "/api/generate"
  )
    return "generation";
  if (generationPath.test(path)) return "forbidden-generation";
  if (
    method === "GET" ||
    method === "HEAD" ||
    (method === "POST" && readOnlyPosts.has(path))
  )
    return "read";
  return "blocked";
}

function matchesEditImage(image, previous) {
  return (
    image === undefined ||
    Boolean(
      previous &&
      image?.projectId === previous.id &&
      image.revision === previous.revision &&
      ["webgl", "software"].includes(image.renderer) &&
      Number.isSafeInteger(image.width) &&
      Number.isSafeInteger(image.height) &&
      image.width > 0 &&
      image.height > 0 &&
      image.width * image.height <= 2_000_000 &&
      typeof image.image === "string" &&
      image.image.length <= 128 * 1024 &&
      /^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(image.image),
    )
  );
}

function matchesWireValue(actual, saved) {
  if (saved === undefined) return actual === undefined;
  return isDeepStrictEqual(actual, JSON.parse(JSON.stringify(saved)));
}

function compactEntities(project) {
  return project.entities.map((entity) => {
    if (entity.geometrySourceId === undefined) return entity;
    const { geometry: _geometry, ...compact } = entity;
    return compact;
  });
}

export function catalogLiveRequestMatches(body, headers, slot, previous) {
  if (
    !catalogLiveSlots.includes(slot) ||
    !catalogLiveUuid.test(headers?.["x-orbsie-client-run-id"] ?? "") ||
    Object.entries(browserHeaders).some(
      ([header, exact]) => headers?.[header] !== exact,
    ) ||
    body?.provider !== "free" ||
    (body.key !== "" && body.key !== undefined) ||
    (body.model !== "" && body.model !== undefined) ||
    body.prompt !== slot.prompt ||
    body.authoringReview !== false ||
    body.authoringResume !== undefined ||
    body.generationContinuation !== undefined ||
    body.generationFeedback !== undefined ||
    body.modelingFeedback !== undefined ||
    !matchesEditImage(body.reviewImage, previous) ||
    body.catalogVisualReference !== undefined ||
    body.selected !== undefined ||
    !Array.isArray(body.project?.entities) ||
    !catalogLiveUuid.test(body.project.id ?? "")
  )
    return false;
  if (slot.phase === "create") {
    return (
      !previous &&
      body.project.revision === 0 &&
      body.project.entities.length === 0 &&
      body.project.game === undefined &&
      body.project.campaign === undefined &&
      (body.project.groups?.length ?? 0) === 0 &&
      body.project.authoring === undefined
    );
  }
  return Boolean(
    previous &&
    body.project.id === previous.id &&
    body.project.revision === previous.revision &&
    matchesWireValue(body.project.entities, compactEntities(previous)) &&
    matchesWireValue(body.project.game, previous.game) &&
    matchesWireValue(body.project.groups, previous.groups) &&
    matchesWireValue(body.project.campaign, previous.campaign) &&
    matchesWireValue(body.project.environment, previous.environment),
  );
}

export async function openCatalogLiveLedger(path, authorization) {
  const file = await open(path, "wx", 0o600);
  const used = new Set();
  let poisoned = false;
  try {
    const folder = await open(dirname(path), "r");
    try {
      await folder.sync();
    } finally {
      await folder.close();
    }
  } catch (error) {
    await file.close();
    throw error;
  }
  return {
    async reserve(slot, identity) {
      if (
        poisoned ||
        !catalogLiveSlots.includes(slot) ||
        used.has(slot.id) ||
        (used.size + 1) * catalogLiveCaps.providerRequestsPerSlot >
          catalogLiveCaps.providerRequests ||
        Date.now() >= Date.parse(authorization.expiresAt) ||
        !catalogLiveUuid.test(identity?.runId ?? "") ||
        !catalogLiveUuid.test(identity?.projectId ?? "")
      )
        throw new Error("catalog-live-reservation-denied");
      used.add(slot.id);
      const entry = {
        authorizationId: authorization.authorizationId,
        slot: slot.id,
        runId: identity.runId,
        projectId: identity.projectId,
        reservedProviderRequests: catalogLiveCaps.providerRequestsPerSlot,
        reservedTotal: used.size * catalogLiveCaps.providerRequestsPerSlot,
        at: new Date().toISOString(),
      };
      try {
        await file.appendFile(JSON.stringify(entry) + "\n");
        await file.sync();
      } catch {
        poisoned = true;
        throw new Error("catalog-live-ledger-unavailable");
      }
      return entry;
    },
    close: () => file.close(),
  };
}

/** Atomically consume the matching one-shot browser slot before awaiting disk. */
export function createCatalogLiveGate(origin, ledger) {
  let armed;
  let activePlan;
  let poisoned = false;
  const seenRunIds = new Set();
  return {
    arm(plan) {
      if (activePlan || poisoned || !catalogLiveSlots.includes(plan?.slot))
        throw new Error("catalog-live-arming-denied");
      armed = plan;
      activePlan = plan;
    },
    disarm() {
      armed = undefined;
      activePlan = undefined;
    },
    get poisoned() {
      return poisoned;
    },
    async check(request) {
      const kind = catalogLiveRequestKind(request, origin);
      if (kind !== "generation" && kind !== "forbidden-generation")
        return { kind };
      const plan = armed;
      const runId = request.headers?.["x-orbsie-client-run-id"];
      if (
        poisoned ||
        kind !== "generation" ||
        !plan ||
        plan.context !== request.context ||
        seenRunIds.has(runId) ||
        !catalogLiveRequestMatches(
          request.body,
          request.headers,
          plan.slot,
          plan.previous,
        )
      ) {
        poisoned = true;
        armed = undefined;
        activePlan?.fail("unapproved-generation-request");
        return { kind: "halt" };
      }
      armed = undefined;
      seenRunIds.add(runId);
      try {
        const entry = await ledger.reserve(plan.slot, {
          runId,
          projectId: request.body.project.id,
        });
        // A concurrent unauthorized request can poison the batch during fsync.
        plan.reserved(entry);
        if (poisoned) return { kind: "halt" };
        return { kind: "send", entry };
      } catch {
        poisoned = true;
        plan.fail("generation-admission-interrupted");
        return { kind: "halt" };
      }
    },
  };
}

export function catalogLiveAccounting(entry, evidence) {
  const chargedProviderRequests = entry.reservedProviderRequests;
  if (!evidence) return { status: "unverified", chargedProviderRequests };
  const attempts = evidence.attempts;
  if (
    !catalogLiveUuid.test(entry.requestId ?? "") ||
    evidence.requestId !== entry.requestId ||
    evidence.provider !== "openai" ||
    evidence.model !== "gpt-6-astra" ||
    evidence.reasoningEffort !== "low" ||
    !Array.isArray(attempts) ||
    attempts.length < 1 ||
    attempts.length > catalogLiveCaps.providerRequestsPerSlot ||
    attempts.some(
      (attempt, index) =>
        !attempt ||
        attempt.round !== index + 1 ||
        attempt.kind !== (index === 0 ? "initial" : "catalog-lookup") ||
        !Number.isSafeInteger(attempt.maxOutputTokens) ||
        attempt.maxOutputTokens < 1 ||
        attempt.maxOutputTokens > catalogLiveCaps.generationMaxTokens ||
        (attempt.outputTokens !== undefined &&
          (!Number.isSafeInteger(attempt.outputTokens) ||
            attempt.outputTokens < 0 ||
            attempt.outputTokens > attempt.maxOutputTokens)),
    )
  )
    return { status: "violated", chargedProviderRequests };
  return {
    status: "verified",
    actualProviderRequests: attempts.length,
    catalogLookupRounds: attempts.length - 1,
    chargedProviderRequests,
    attempts: attempts.map(
      ({ round, kind, maxOutputTokens, outputTokens }) => ({
        round,
        kind,
        maxOutputTokens,
        ...(outputTokens === undefined ? {} : { outputTokens }),
      }),
    ),
  };
}
