import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { validatedGenerationRequestId } from "../generation-observability";

const MAX_CAPTURE_BYTES = 2 * 1024 * 1024;
const REJECTED_RESPONSE_READ_TIMEOUT_MS = 750;
const sources = [
  "generation",
  "review",
  "hosted-generation",
  "hosted-review",
] as const;
const formats = ["sse", "json", "text", "ndjson", "other"] as const;

type Source = (typeof sources)[number];
type Format = (typeof formats)[number];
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
  observedBytes: number;
  capturedBytes: number;
  complete: boolean;
  truncated: boolean;
};

async function storeCapture(metadata: CaptureMetadata, body: Buffer) {
  let stored = false;
  try {
    // Isolated providers can load the reader without initializing PostgreSQL.
    const { withDatabaseTransaction } = await import("./trial");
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
             (id,request_id,source,round,format,observed_bytes,captured_bytes,complete,truncated,body)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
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
          ],
        );
      },
      { acquireTimeoutMs: 500, lockTimeoutMs: 100, statementTimeoutMs: 500 },
    );
    stored = true;
  } catch {
    // Errors from the database may include parameter values.
  }
  try {
    console.info(
      JSON.stringify({
        schemaVersion: 1,
        event: "raw-provider-output",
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
}: {
  requestId?: string;
  source: Source;
  round: number;
  format: Format;
}): RawProviderOutput | undefined {
  if (process.env.ORBSIE_RAW_PROVIDER_LOGS !== "1") return;
  const id = validatedGenerationRequestId(requestId);
  if (
    !id ||
    !sources.includes(source) ||
    !Number.isInteger(round) ||
    round < 1 ||
    round > 3 ||
    !formats.includes(format)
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
      buffer ??= Buffer.allocUnsafe(MAX_CAPTURE_BYTES);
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
        observedBytes,
        capturedBytes,
        complete: complete === true,
        truncated: observedBytes > capturedBytes,
      };
      finishPromise = Promise.resolve().then(() =>
        storeCapture(metadata, body),
      );
      return finishPromise;
    },
  };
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
