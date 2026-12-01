import { createHash } from "node:crypto";
import { freeProviderConfig } from "./free-provider-config";

const GATEWAY_CREDITS_URL = "https://ai-gateway.vercel.sh/v1/credits";
const OPENROUTER_KEY_URL = "https://openrouter.ai/api/v1/key";
export const FREE_PROVIDER_CREDITS_TIMEOUT_MS = 2_500;
export const FREE_PROVIDER_CREDITS_CACHE_MS = 10_000;

type AvailabilityCache = {
  fingerprint: string;
  available: boolean;
  expiresAt: number;
};

type DiagnosticReason =
  | "missing_key"
  | "upstream_http_failure"
  | "malformed_credits_body"
  | "malformed_openrouter_body"
  | "nonpositive_balance"
  | "free_tier_key"
  | "management_key"
  | "timeout"
  | "fetch_error"
  | "available";

type JsonKind =
  "array" | "boolean" | "null" | "number" | "object" | "string" | "unreadable";

type CreditsBodySchema = {
  jsonKind: JsonKind;
  keys?: string[];
  balanceKind?: JsonKind;
  dataKeys?: string[];
  creditsKeys?: string[];
  isFreeTierKind?: JsonKind;
  isManagementKeyKind?: JsonKind;
  limitKind?: JsonKind;
  limitRemainingKind?: JsonKind;
};

type FreeProviderConfig = NonNullable<ReturnType<typeof freeProviderConfig>>;

type AvailabilityDiagnostic = {
  event: "free_provider_credits_probe";
  reason: DiagnosticReason;
  status?: number;
  schema?: CreditsBodySchema;
};

type ProbeResult = {
  available: boolean;
  diagnostic: AvailabilityDiagnostic;
};

type JsonProbeResult =
  | { ok: true; body: unknown }
  | { ok: false; diagnostic: AvailabilityDiagnostic };

const MAX_SCHEMA_KEYS_PER_OBJECT = 8;
const MAX_SCHEMA_KEY_LENGTH = 32;
const MAX_BALANCE_STRING_LENGTH = 512;
const ASCII_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DECIMAL_BALANCE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

type ParsedBalance = { valid: true; value: number } | { valid: false };

function diagnostic(
  reason: DiagnosticReason,
  status?: number,
  schema?: CreditsBodySchema,
): AvailabilityDiagnostic {
  return {
    event: "free_provider_credits_probe",
    reason,
    ...(status === undefined ? {} : { status }),
    ...(schema === undefined ? {} : { schema }),
  };
}

function jsonKind(value: unknown): JsonKind {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "boolean":
      return "boolean";
    case "number":
      return "number";
    case "object":
      return "object";
    case "string":
      return "string";
    default:
      return "unreadable";
  }
}

function boundedIdentifierKeys(value: unknown): string[] | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return undefined;

  try {
    return Object.keys(value)
      .filter((key) => ASCII_IDENTIFIER.test(key))
      .slice(0, MAX_SCHEMA_KEYS_PER_OBJECT)
      .map((key) => key.slice(0, MAX_SCHEMA_KEY_LENGTH));
  } catch {
    return undefined;
  }
}

function safeHasOwn(value: unknown, key: string): boolean {
  if (typeof value !== "object" || value === null) return false;
  try {
    return Object.hasOwn(value, key);
  } catch {
    return false;
  }
}

function safeProperty(value: unknown, key: string): unknown {
  if (!safeHasOwn(value, key)) return undefined;
  try {
    return (value as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function creditsBodySchema(value: unknown): CreditsBodySchema {
  const kind = jsonKind(value);
  if (kind !== "object") return { jsonKind: kind };

  const keys = boundedIdentifierKeys(value) ?? [];
  const schema: CreditsBodySchema = { jsonKind: kind, keys };
  if (safeHasOwn(value, "balance")) {
    schema.balanceKind = jsonKind(safeProperty(value, "balance"));
  }
  for (const name of ["data", "credits"] as const) {
    const nestedKeys = boundedIdentifierKeys(safeProperty(value, name));
    if (nestedKeys !== undefined) {
      schema[name === "data" ? "dataKeys" : "creditsKeys"] = nestedKeys;
    }
  }
  return schema;
}

function openRouterBodySchema(value: unknown): CreditsBodySchema {
  const kind = jsonKind(value);
  if (kind !== "object") return { jsonKind: kind };

  const keys = (boundedIdentifierKeys(value) ?? []).filter((key) =>
    key === "data"
  );
  const schema: CreditsBodySchema = { jsonKind: kind, keys };
  const data = safeProperty(value, "data");
  const dataKeys = boundedIdentifierKeys(data);
  if (dataKeys !== undefined) {
    const documentedKeys = new Set([
      "label",
      "limit",
      "limit_remaining",
      "limit_reset",
      "include_byok_in_limit",
      "is_free_tier",
      "is_management_key",
      "rate_limit",
    ]);
    schema.dataKeys = dataKeys.filter((key) => documentedKeys.has(key));
  }
  if (safeHasOwn(data, "is_free_tier")) {
    schema.isFreeTierKind = jsonKind(safeProperty(data, "is_free_tier"));
  }
  if (safeHasOwn(data, "is_management_key")) {
    schema.isManagementKeyKind = jsonKind(
      safeProperty(data, "is_management_key"),
    );
  }
  if (safeHasOwn(data, "limit")) {
    schema.limitKind = jsonKind(safeProperty(data, "limit"));
  }
  if (safeHasOwn(data, "limit_remaining")) {
    schema.limitRemainingKind = jsonKind(
      safeProperty(data, "limit_remaining"),
    );
  }
  return schema;
}

function parseCreditsBalance(value: unknown): ParsedBalance {
  if (typeof value === "number") {
    return Number.isFinite(value) ? { valid: true, value } : { valid: false };
  }
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_BALANCE_STRING_LENGTH ||
    !DECIMAL_BALANCE.test(value)
  ) {
    return { valid: false };
  }

  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? { valid: true, value: parsed }
    : { valid: false };
}

export function createFreeProviderAvailability(
  options: {
    fetcher?: typeof fetch;
    timeoutMs?: number;
    cacheMs?: number;
    logger?: (event: AvailabilityDiagnostic) => void;
  } = {},
) {
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? FREE_PROVIDER_CREDITS_TIMEOUT_MS;
  const cacheMs = options.cacheMs ?? FREE_PROVIDER_CREDITS_CACHE_MS;
  const logger =
    options.logger ?? ((event) => console.info(JSON.stringify(event)));
  let cached: AvailabilityCache | undefined;
  let pending: { fingerprint: string; promise: Promise<boolean> } | undefined;
  let lastLoggedDiagnostic: string | undefined;

  function logDiagnostic(event: AvailabilityDiagnostic, identity = "") {
    // Log only changes in probe state so repeated requests do not flood logs.
    const schemaSignature =
      event.reason === "malformed_credits_body" ||
      event.reason === "malformed_openrouter_body"
        ? JSON.stringify(event.schema)
        : "";
    const signature = `${identity}:${event.reason}:${event.status ?? ""}:${schemaSignature}`;
    if (signature === lastLoggedDiagnostic) return;
    lastLoggedDiagnostic = signature;
    try {
      logger(event);
    } catch {
      // Diagnostics must never change availability or admission behavior.
    }
  }

  return async function freeProviderAvailable() {
    const config = freeProviderConfig();
    const key = config?.key;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(config ? [config.provider, config.model, key] : null))
      .digest("hex");
    if (!key) {
      logDiagnostic(diagnostic("missing_key"), fingerprint);
      return false;
    }

    if (cached?.fingerprint === fingerprint && cached.expiresAt > Date.now())
      return cached.available;
    if (pending?.fingerprint === fingerprint) return pending.promise;

    const promise = checkProvider(config!, fetcher, timeoutMs).then((result) => {
      logDiagnostic(result.diagnostic, fingerprint);
      if (pending?.promise === promise) {
        cached = {
          fingerprint,
          available: result.available,
          expiresAt: Date.now() + cacheMs,
        };
        pending = undefined;
      }
      return result.available;
    });
    pending = { fingerprint, promise };
    return promise;
  };
}

async function checkProvider(
  config: FreeProviderConfig,
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<ProbeResult> {
  // The caller has already rejected a missing key.
  const key = config.key;
  if (!key) return { available: false, diagnostic: diagnostic("missing_key") };
  return config.provider === "openrouter"
    ? checkOpenRouterKey(key, fetcher, timeoutMs)
    : checkCredits(key, fetcher, timeoutMs);
}

async function checkCredits(
  key: string,
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<ProbeResult> {
  const result = await probeJson(
    GATEWAY_CREDITS_URL,
    key,
    fetcher,
    timeoutMs,
    "malformed_credits_body",
  );
  if (!result.ok) return { available: false, diagnostic: result.diagnostic };

  const { body } = result;
  if (typeof body !== "object" || body === null || !("balance" in body)) {
    return {
      available: false,
      diagnostic: diagnostic(
        "malformed_credits_body",
        undefined,
        creditsBodySchema(body),
      ),
    };
  }
  const parsedBalance = parseCreditsBalance(
    (body as { balance?: unknown }).balance,
  );
  if (!parsedBalance.valid) {
    return {
      available: false,
      diagnostic: diagnostic(
        "malformed_credits_body",
        undefined,
        creditsBodySchema(body),
      ),
    };
  }
  if (parsedBalance.value <= 0) {
    return { available: false, diagnostic: diagnostic("nonpositive_balance") };
  }
  return { available: true, diagnostic: diagnostic("available") };
}

async function checkOpenRouterKey(
  key: string,
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<ProbeResult> {
  const result = await probeJson(
    OPENROUTER_KEY_URL,
    key,
    fetcher,
    timeoutMs,
    "malformed_openrouter_body",
  );
  if (!result.ok) return { available: false, diagnostic: result.diagnostic };

  const { body } = result;
  const data = safeProperty(body, "data");
  const isFreeTier = safeProperty(data, "is_free_tier");
  const isManagementKey = safeProperty(data, "is_management_key");
  const limit = safeProperty(data, "limit");
  const limitRemaining = safeProperty(data, "limit_remaining");
  const schema = openRouterBodySchema(body);

  if (
    typeof data !== "object" ||
    data === null ||
    Array.isArray(data) ||
    typeof isFreeTier !== "boolean" ||
    typeof isManagementKey !== "boolean" ||
    !validLimit(limit) ||
    !validLimitRemaining(limitRemaining, limit)
  ) {
    return {
      available: false,
      diagnostic: diagnostic("malformed_openrouter_body", undefined, schema),
    };
  }
  if (isFreeTier) {
    return { available: false, diagnostic: diagnostic("free_tier_key") };
  }
  if (isManagementKey) {
    return { available: false, diagnostic: diagnostic("management_key") };
  }
  if (typeof limitRemaining === "number" && limitRemaining <= 0) {
    return { available: false, diagnostic: diagnostic("nonpositive_balance") };
  }
  return { available: true, diagnostic: diagnostic("available") };
}

async function probeJson(
  url: string,
  key: string,
  fetcher: typeof fetch,
  timeoutMs: number,
  malformedReason: "malformed_credits_body" | "malformed_openrouter_body",
): Promise<JsonProbeResult> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const request = (async (): Promise<JsonProbeResult> => {
    let response: Response;
    try {
      response = await fetcher(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${key}` },
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      });
    } catch {
      return { ok: false, diagnostic: diagnostic("fetch_error") };
    }
    if (!response.ok) {
      return {
        ok: false,
        diagnostic: diagnostic("upstream_http_failure", response.status),
      };
    }
    try {
      return { ok: true, body: await response.json() };
    } catch {
      return {
        ok: false,
        diagnostic: diagnostic(malformedReason, undefined, {
          jsonKind: "unreadable",
        }),
      };
    }
  })();
  const deadline = new Promise<JsonProbeResult>((resolve) => {
    timeout = setTimeout(() => {
      controller.abort();
      resolve({ ok: false, diagnostic: diagnostic("timeout") });
    }, timeoutMs);
  });

  try {
    return await Promise.race([request, deadline]);
  } catch {
    return { ok: false, diagnostic: diagnostic("fetch_error") };
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

function validLimit(value: unknown): value is number | null {
  return value === null ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0);
}

function validLimitRemaining(
  value: unknown,
  limit: unknown,
): value is number | null {
  if (value === null) return limit === null;
  return typeof value === "number" && Number.isFinite(value);
}

const productionAvailability = createFreeProviderAvailability();

export function freeProviderAvailable() {
  return productionAvailability();
}
