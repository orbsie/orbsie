import { MAX_CATALOG_PLAYBACK_RESPONSE_BYTES } from "./asset-playback-catalog";

function unavailable(): never {
  throw Error("Catalog playback information is unavailable. Try again.");
}

async function readBoundedJSON(response: Response): Promise<unknown> {
  if (!response.ok || !response.body) unavailable();

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  let done = false;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        done = true;
        try {
          return JSON.parse(text + decoder.decode());
        } catch {
          unavailable();
        }
      }
      size += next.value.byteLength;
      if (size > MAX_CATALOG_PLAYBACK_RESPONSE_BYTES) unavailable();
      text += decoder.decode(next.value, { stream: true });
    }
  } finally {
    if (!done) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Read a bounded playback-only response for the selected catalog IDs. */
export async function readCatalogPlayback(
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(15_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await fetch("/api/catalog/playback", {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assetIds: [...ids] }),
      signal: requestSignal,
    });
    return await readBoundedJSON(response);
  } catch (error) {
    if (
      requestSignal.aborted ||
      (error instanceof DOMException &&
        (error.name === "AbortError" || error.name === "TimeoutError"))
    )
      throw error;
    unavailable();
  }
}
