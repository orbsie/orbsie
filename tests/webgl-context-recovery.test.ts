import { describe, expect, it } from "vitest";
import {
  WEBGL_CONTEXT_RESTORE_DELAY_MS,
  WEBGL_CONTEXT_STABLE_MS,
  WebGLContextRecovery,
} from "../src/lib/webgl-context-recovery";

describe("WebGL context recovery", () => {
  it("restores a transient loss and falls back only after two failed restores", () => {
    const recovery = new WebGLContextRecovery();
    expect(recovery.interrupt(1_000)).toBe("restore");
    recovery.rendererStarted(2_500);
    // The rebuilt context was lost again within seconds: one failed restore.
    expect(recovery.interrupt(5_000)).toBe("restore");
    expect(recovery.failedRestores).toBe(1);
    recovery.rendererStarted(6_500);
    // Second failed restore inside the window.
    expect(recovery.interrupt(9_000)).toBe("fallback");
  });

  it("restores every loss when each rebuild worked, even three in a minute", () => {
    const recovery = new WebGLContextRecovery();
    for (const lossAt of [0, 20_000, 40_000]) {
      expect(recovery.interrupt(lossAt)).toBe("restore");
      recovery.rendererStarted(lossAt + WEBGL_CONTEXT_RESTORE_DELAY_MS);
    }
    expect(recovery.failedRestores).toBe(0);
  });

  it("never counts losses from backgrounding, however often the player switches apps", () => {
    const recovery = new WebGLContextRecovery();
    let now = 0;
    expect(recovery.interrupt(now)).toBe("restore");
    for (let switchIndex = 0; switchIndex < 6; switchIndex += 1) {
      now += 1_500;
      recovery.rendererStarted(now);
      // A few seconds of play, then off to another app.
      now += 3_000;
      recovery.visibilityChanged(now, false);
      now += 2_000;
      // The GPU process drops the background context; the loss may arrive
      // while hidden or only once the page is shown again.
      const deliveredWhileHidden = switchIndex % 2 === 0;
      if (!deliveredWhileHidden) recovery.visibilityChanged(now, true);
      expect(
        recovery.interrupt(now + 100, { hidden: deliveredWhileHidden }),
      ).toBe("restore");
      if (deliveredWhileHidden) recovery.visibilityChanged(now + 1_000, true);
    }
    expect(recovery.failedRestores).toBe(0);
  });

  it("counts a loss while still hidden as backgrounding, not a failed restore", () => {
    const recovery = new WebGLContextRecovery();
    expect(recovery.interrupt(0)).toBe("restore");
    recovery.rendererStarted(1_500);
    expect(recovery.interrupt(3_000, { hidden: true })).toBe("restore");
    recovery.rendererStarted(4_500);
    expect(recovery.interrupt(5_000, { hidden: true })).toBe("restore");
    expect(recovery.failedRestores).toBe(0);
  });

  it("treats a rebuilt renderer that cannot start as a failed restore", () => {
    const recovery = new WebGLContextRecovery();
    expect(recovery.interrupt(0)).toBe("restore");
    expect(recovery.interrupt(1_600, { failedStart: true })).toBe("restore");
    expect(recovery.interrupt(3_200, { failedStart: true })).toBe("fallback");
  });

  it("starts the stable window of a rebuild made while hidden once the page is shown", () => {
    const recovery = new WebGLContextRecovery();
    expect(recovery.interrupt(0, { hidden: true })).toBe("restore");
    recovery.rendererStarted(500, false);
    recovery.visibilityChanged(30_000, true);
    expect(recovery.interrupt(32_000)).toBe("restore");
    expect(recovery.failedRestores).toBe(1);
    recovery.rendererStarted(33_500);
    expect(recovery.interrupt(33_500 + WEBGL_CONTEXT_STABLE_MS + 1)).toBe(
      "restore",
    );
    expect(recovery.failedRestores).toBe(1);
  });

  it("forgets failed restores outside the window", () => {
    const recovery = new WebGLContextRecovery();
    expect(recovery.interrupt(0)).toBe("restore");
    recovery.rendererStarted(1_500);
    expect(recovery.interrupt(3_000)).toBe("restore");
    recovery.rendererStarted(4_500);
    // Worked this time; a minute later it fails once more.
    expect(recovery.interrupt(65_000)).toBe("restore");
    recovery.rendererStarted(66_500);
    expect(recovery.interrupt(68_000)).toBe("restore");
    expect(recovery.failedRestores).toBe(1);
  });
});
