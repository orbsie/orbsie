import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { validatedGenerationRequestId } from "../generation-observability";
import { MAX_GENERATION_PROVIDER_ROUNDS } from "../generation-rounds";

const MAX_CAPTURE_BYTES = 10 * 1024 * 1024;
const REJECTED_RESPONSE_READ_TIMEOUT_MS = 750;
const sources = [
  "generation",
  "review",
  "hosted-generation",
  "hosted-review",
] as const;
const formats = ["sse", "json", "text", "ndjson", "other"] as const;
const stages = [
  "scene-input",
  "provider-input",
  "provider-output",
  "scene-output",
] as const;

type Source = (typeof sources)[number];
type Format = (typeof formats)[number];
type Stage = (typeof stages)[number];
type CaptureOptions = {
  requestId?: string;
  source: Source;
  round: number;
  format: Format;
  stage?: Stage;
  secrets?: readonly string[];
};
type RawProviderOutput = {
  append(chunk: Uint8Array): void;
  finish(complete: boolean): Promise<void>;
};
type CaptureMetadata = {
  captureId: string;
  requestId: string;
  source: Source;
  round: number;
  format: Format;
  stage: Stage;
  observedBytes: number;
  capturedBytes: number;
  complete: boolean;
  truncated: boolean;
};

let transactionModule: Promise<typeof import("./trial")> | undefined;

async function storeCapture(metadata: CaptureMetadata, body: Buffer) {
  let stored = false;
  try {
    // Isolated providers can load the reader without initializing PostgreSQL.
    transactionModule ??= import("./trial").catch((error: unknown) => {
      transactionModule = undefined;
      throw error;
    });
    const { withDatabaseTransaction } = await transactionModule;
    await withDatabaseTransaction(
      async (client) => {
        await client.query(
          `WITH expired AS (
             SELECT id FROM public.orbsie_raw_provider_outputs
             WHERE created_at <= now() - interval '7 days'
             ORDER BY created_at, id LIMIT 64 FOR UPDATE SKIP LOCKED
           ), pruned AS (
             DELETE FROM public.orbsie_raw_provider_outputs
             USING expired WHERE orbsie_raw_provider_outputs.id=expired.id
           )
           INSERT INTO public.orbsie_raw_provider_outputs
             (id,request_id,source,round,format,observed_bytes,captured_bytes,complete,truncated,body,stage,capture_limit)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            metadata.captureId,
            metadata.requestId,
            metadata.source,
            metadata.round,
            metadata.format,
            metadata.observedBytes,
            metadata.capturedBytes,
            metadata.complete,
            metadata.truncated,
            body,
            metadata.stage,
            MAX_CAPTURE_BYTES,
          ],
        );
      },
      {
        acquireTimeoutMs: 500,
        lockTimeoutMs: 100,
        statementTimeoutMs: body.length > 2 * 1024 * 1024 ? 2_000 : 500,
      },
    );
    stored = true;
  } catch {
    // Errors from the database may include parameter values.
  }
  try {
    console.info(
      JSON.stringify({
        schemaVersion: 2,
        event:
          metadata.stage === "provider-output"
            ? "raw-provider-output"
            : "authoring-trace",
        ...metadata,
        stored,
        ...(stored ? {} : { failure: "storage-unavailable" }),
      }),
    );
  } catch {
    // Diagnostics may fail independently of generation.
  }
}

/** Snapshot response bytes before decoding, using only an ID issued by the server. */
export function createRawProviderOutput({
  requestId,
  source,
  round,
  format,
  stage = "provider-output",
  secrets = [],
}: CaptureOptions): RawProviderOutput | undefined {
  if (process.env.ORBSIE_RAW_PROVIDER_LOGS !== "1") return;
  const id = validatedGenerationRequestId(requestId);
  if (
    !id ||
    !sources.includes(source) ||
    !Number.isInteger(round) ||
    round < 1 ||
    round > MAX_GENERATION_PROVIDER_ROUNDS ||
    !formats.includes(format) ||
    !stages.includes(stage)
  )
    return;

  const captureId = randomUUID();
  let buffer: Buffer | undefined;
  let observedBytes = 0;
  let capturedBytes = 0;
  let finishPromise: Promise<void> | undefined;

  return {
    append(chunk) {
      if (finishPromise) return;
      observedBytes += chunk.byteLength;
      const copyBytes = Math.min(
        MAX_CAPTURE_BYTES - capturedBytes,
        chunk.byteLength,
      );
      if (copyBytes === 0) return;
      const end = capturedBytes + copyBytes;
      if (!buffer || buffer.length < end) {
        const grown = Buffer.allocUnsafe(
          Math.min(
            MAX_CAPTURE_BYTES,
            Math.max(16 * 1024, end, (buffer?.length ?? 0) * 2),
          ),
        );
        buffer?.copy(grown, 0, 0, capturedBytes);
        buffer = grown;
      }
      buffer.set(chunk.subarray(0, copyBytes), capturedBytes);
      capturedBytes += copyBytes;
    },
    finish(complete) {
      if (finishPromise) return finishPromise;
      const body = buffer?.subarray(0, capturedBytes) ?? Buffer.alloc(0);
      buffer = undefined;
      const metadata = {
        captureId,
        requestId: id,
        source,
        round,
        format,
        stage,
        observedBytes,
        capturedBytes,
        complete: complete === true,
        truncated: observedBytes > capturedBytes,
      };
      finishPromise = Promise.resolve()
        .then(() => {
          redactTraceCredentials(body, secrets);
          return storeCapture(metadata, body);
        })
        .catch(() => undefined);
      return finishPromise;
    },
  };
}

// Scan Latin-1 so match offsets are byte offsets. Mask in place to preserve
// stream framing and the original byte counts, including incomplete records.
function redactTraceCredentials(body: Buffer, secrets: readonly string[]) {
  const text = body.toString("latin1");
  for (const secret of secrets) {
    if (secret.length < 8) continue;
    for (const value of [secret, JSON.stringify(secret).slice(1, -1)]) {
      const bytes = Buffer.from(value).toString("latin1");
      let offset = text.indexOf(bytes);
      while (offset >= 0) {
        body.fill(42, offset, offset + bytes.length);
        offset = text.indexOf(bytes, offset + bytes.length);
      }
    }
  }
  const sensitiveField =
    /"(?:api[-_]?key|provider[-_]?key|authorization|cookie|set-cookie|access[-_]?token|refresh[-_]?token|client[-_]?secret|password|session[-_]?token)"\s*:\s*"((?:\\.|[^"\\])*)"/dgi;
  for (const match of text.matchAll(sensitiveField)) {
    const [start, end] = match.indices![1]!;
    body.fill(42, start, end);
  }
  const credential =
    /\b(?:sk-(?:or-v1-|proj-|svcacct-)[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|ya29\.[A-Za-z0-9_-]{12,}|(?:Bearer|Basic)\s+[A-Za-z0-9+/_=.~-]{12,})/dgi;
  for (const match of text.matchAll(credential)) {
    const [start, end] = match.indices![0]!;
    body.fill(42, start, end);
  }
}

export function recordAuthoringTrace(
  options: CaptureOptions,
  body: string | object,
) {
  const capture = createRawProviderOutput(options);
  if (!capture) return;
  try {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    capture.append(Buffer.from(text, "utf8"));
    return capture.finish(true);
  } catch {
    // A diagnostic write must never change an authoring result.
  }
}

/** Drain a bounded prefix of a rejected HTTP response before discarding it. */
export async function captureRejectedProviderResponse(
  response: Response,
  capture: RawProviderOutput | undefined,
): Promise<void> {
  const body = response.body;
  if (!capture) {
    void body?.cancel().catch(() => undefined);
    return;
  }
  if (!body) {
    await capture.finish(true);
    return;
  }

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let complete = false;
  let observedBytes = 0;
  try {
    const activeReader = (reader = body.getReader());
    const deadline = performance.now() + REJECTED_RESPONSE_READ_TIMEOUT_MS;
    timeout = setTimeout(() => {
      timedOut = true;
      void activeReader.cancel().catch(() => undefined);
    }, REJECTED_RESPONSE_READ_TIMEOUT_MS);
    while (observedBytes < MAX_CAPTURE_BYTES && performance.now() < deadline) {
      const chunk = await activeReader.read();
      if (chunk.done) {
        complete = !timedOut;
        break;
      }
      capture.append(chunk.value);
      observedBytes += chunk.value.byteLength;
    }
  } catch {
    // A rejected or interrupted upstream body may still have a useful prefix.
  } finally {
    clearTimeout(timeout);
    if (!complete && !timedOut) void reader?.cancel().catch(() => undefined);
    reader?.releaseLock();
    await capture.finish(complete);
  }
}
