import { describe, expect, it } from "vitest";
import {
  WEBGL_CONTEXT_RESTORE_WINDOW_MS,
  WebGLContextRecovery,
} from "../src/lib/webgl-context-recovery";

describe("WebGL context recovery", () => {
  it("restores a transient loss and falls back only after two failed restores", () => {
    const recovery = new WebGLContextRecovery();
    expect(recovery.interrupt(1_000)).toBe("restore");
    // The restored context was lost again: first failed restore.
    expect(recovery.interrupt(5_000)).toBe("restore");
    // Second failed restore inside the window.
    expect(recovery.interrupt(9_000)).toBe("fallback");
  });

  it("forgets interruptions outside the window so routine backgrounding never falls back", () => {
    const recovery = new WebGLContextRecovery();
    let now = 0;
    for (let index = 0; index < 20; index += 1) {
      expect(recovery.interrupt(now)).toBe("restore");
      now += WEBGL_CONTEXT_RESTORE_WINDOW_MS / 2 + 1;
    }
    expect(recovery.recentInterruptions).toBe(2);
  });
});
