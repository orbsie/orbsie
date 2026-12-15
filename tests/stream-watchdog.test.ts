import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  StreamStalledError,
  watchStreamReader,
} from "../src/lib/stream-watchdog";

const bytes = (text: string) => new TextEncoder().encode(text);

/** A reader whose chunks the test hands out one at a time. */
function manualReader() {
  const pending: Array<(result: ReadableStreamReadResult<Uint8Array>) => void> =
    [];
  const reader = {
    read: vi.fn(
      () =>
        new Promise<ReadableStreamReadResult<Uint8Array>>((resolve) =>
          pending.push(resolve),
        ),
    ),
    cancel: vi.fn(async () => {
      for (const resolve of pending.splice(0))
        resolve({ done: true, value: undefined });
    }),
  };
  return {
    reader,
    send(text: string) {
      pending.shift()?.({ done: false, value: bytes(text) });
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("stream watchdog", () => {
  it("says the build is still working after 12 s without a record", async () => {
    const stream = manualReader();
    const onStillWorking = vi.fn();
    const onResume = vi.fn();
    const watched = watchStreamReader(stream.reader, {
      onStillWorking,
      onResume,
    });

    // Keepalives arrive every 10 s but no record does.
    let read = watched.read();
    await vi.advanceTimersByTimeAsync(10_000);
    stream.send("\n");
    await read;
    expect(onStillWorking).not.toHaveBeenCalled();
    read = watched.read();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(onStillWorking).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onStillWorking).toHaveBeenCalledOnce();
    expect(onStillWorking).toHaveBeenCalledWith(12_000);

    // One cue per quiet spell, however many keepalives follow.
    await vi.advanceTimersByTimeAsync(8_000);
    stream.send("\n");
    await read;
    read = watched.read();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onStillWorking).toHaveBeenCalledOnce();

    stream.send('{"type":"note"}\n');
    await read;
    watched.record();
    expect(onResume).toHaveBeenCalledOnce();
    read = watched.read();
    await vi.advanceTimersByTimeAsync(11_999);
    expect(onStillWorking).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(onStillWorking).toHaveBeenCalledTimes(2);
    stream.send("\n");
    await read;
  });

  it("never cues a stream that keeps sending records", async () => {
    const stream = manualReader();
    const onStillWorking = vi.fn();
    const watched = watchStreamReader(stream.reader, { onStillWorking });
    for (let index = 0; index < 20; index++) {
      const read = watched.read();
      await vi.advanceTimersByTimeAsync(5_000);
      stream.send(`{"index":${index}}\n`);
      await read;
      watched.record();
    }
    expect(onStillWorking).not.toHaveBeenCalled();
  });

  it("does not count time the reader spends applying records", async () => {
    const stream = manualReader();
    const onStillWorking = vi.fn();
    const watched = watchStreamReader(stream.reader, { onStillWorking });
    let read = watched.read();
    await vi.advanceTimersByTimeAsync(6_000);
    stream.send("\n");
    await read;
    // Busy for a minute without reading.
    await vi.advanceTimersByTimeAsync(60_000);
    read = watched.read();
    await vi.advanceTimersByTimeAsync(5_999);
    expect(onStillWorking).not.toHaveBeenCalled();
    stream.send("\n");
    await read;
  });

  it("ends a read after 35 s without any bytes", async () => {
    const stream = manualReader();
    const watched = watchStreamReader(stream.reader);
    let read = watched.read();
    await vi.advanceTimersByTimeAsync(34_000);
    stream.send("\n");
    await expect(read).resolves.toMatchObject({ done: false });

    read = watched.read();
    const failure = expect(read).rejects.toBeInstanceOf(StreamStalledError);
    await vi.advanceTimersByTimeAsync(35_000);
    await failure;
    expect(stream.reader.cancel).toHaveBeenCalledWith(
      expect.any(StreamStalledError),
    );
  });

  it("gives a suspended page a fresh window before giving up", async () => {
    let now = 0;
    const timers: Array<{ at: number; callback: () => void }> = [];
    const clock = {
      now: () => now,
      setTimeout: (callback: () => void, delay: number) => {
        const timer = { at: now + delay, callback };
        timers.push(timer);
        return timer as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout: (timer: ReturnType<typeof setTimeout>) => {
        const index = timers.indexOf(timer as never);
        if (index >= 0) timers.splice(index, 1);
      },
    };
    const stream = manualReader();
    const watched = watchStreamReader(stream.reader, { clock });
    const read = watched.read();
    let rejected = false;
    read.catch(() => (rejected = true));
    // The device slept for five minutes, then the timer ran.
    now = 300_000;
    timers.shift()!.callback();
    await Promise.resolve();
    expect(rejected).toBe(false);
    stream.send("\n");
    await expect(read).resolves.toMatchObject({ done: false });
  });

  it("passes stream errors through", async () => {
    const watched = watchStreamReader({
      read: () => Promise.reject(new TypeError("network error")),
      cancel: async () => undefined,
    });
    await expect(watched.read()).rejects.toThrow("network error");
  });
});
