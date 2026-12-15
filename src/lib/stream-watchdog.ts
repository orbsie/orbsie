/**
 * Watches a generation stream for silence. The server writes a blank line at
 * least every 10 s while it works, so:
 * - about 12 s of waiting without a complete record shows "Still working";
 * - 35 s without any bytes (three missed keepalives) ends the read as a
 *   dropped connection, so the usual recovery can take over.
 * Only time spent waiting on the network counts: a reader busy applying
 * records is not stalled.
 */
export const STREAM_STILL_WORKING_MS = 12_000;
export const STREAM_STALL_MS = 35_000;
// A timer this late means the page was suspended, not that the stream died:
// give the buffered bytes a fresh window to arrive.
const SUSPENDED_LATENESS_MS = 10_000;

export class StreamStalledError extends Error {
  constructor() {
    super("The build stopped sending updates.");
    this.name = "StreamStalledError";
  }
}

type Timer = ReturnType<typeof setTimeout>;
export type WatchdogClock = {
  now(): number;
  setTimeout(callback: () => void, delay: number): Timer;
  clearTimeout(timer: Timer): void;
};

const systemClock: WatchdogClock = {
  now: () => Date.now(),
  setTimeout: (callback, delay) => setTimeout(callback, delay),
  clearTimeout: (timer) => clearTimeout(timer),
};

export function watchStreamReader<T extends { byteLength: number }>(
  reader: Pick<ReadableStreamDefaultReader<T>, "read" | "cancel">,
  {
    onStillWorking,
    onResume,
    stillWorkingMs = STREAM_STILL_WORKING_MS,
    stallMs = STREAM_STALL_MS,
    clock = systemClock,
  }: {
    /** Called once per quiet spell, with how long the reader has waited. */
    onStillWorking?: (waitedMs: number) => void;
    /** Called when a record arrives after onStillWorking. */
    onResume?: () => void;
    stillWorkingMs?: number;
    stallMs?: number;
    clock?: WatchdogClock;
  } = {},
) {
  // Network wait since the last complete record.
  let waited = 0;
  let stillWorking = false;
  return {
    read(): Promise<ReadableStreamReadResult<T>> {
      const startedAt = clock.now();
      return new Promise((resolve, reject) => {
        let settled = false;
        let quiet: Timer | undefined;
        let stall: Timer | undefined;
        const settle = () => {
          settled = true;
          if (quiet !== undefined) clock.clearTimeout(quiet);
          if (stall !== undefined) clock.clearTimeout(stall);
          waited += clock.now() - startedAt;
        };
        if (!stillWorking && onStillWorking)
          quiet = clock.setTimeout(
            () => {
              quiet = undefined;
              if (settled) return;
              stillWorking = true;
              onStillWorking(waited + clock.now() - startedAt);
            },
            Math.max(0, stillWorkingMs - waited),
          );
        const armStall = () => {
          const armedAt = clock.now();
          stall = clock.setTimeout(() => {
            stall = undefined;
            if (settled) return;
            if (clock.now() - armedAt - stallMs > SUSPENDED_LATENESS_MS) {
              armStall();
              return;
            }
            settle();
            const error = new StreamStalledError();
            reject(error);
            void reader.cancel(error).catch(() => undefined);
          }, stallMs);
        };
        armStall();
        reader.read().then(
          (result) => {
            if (settled) return;
            settle();
            resolve(result);
          },
          (error: unknown) => {
            if (settled) return;
            settle();
            reject(error);
          },
        );
      });
    },
    /** A complete record arrived: the stream is making progress. */
    record() {
      waited = 0;
      if (!stillWorking) return;
      stillWorking = false;
      onResume?.();
    },
  };
}
