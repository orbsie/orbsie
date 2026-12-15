import { randomFillSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { playerHTML } from "../src/lib/export";
import {
  PLAYER_BOOT_SCRIPT,
  PLAYER_BOOT_SCRIPT_TAG,
  PLAYER_START_ERROR_MESSAGE,
} from "../src/lib/player-boot";

type Listener = (event: { target?: unknown }) => void;

class FakeElement {
  id = "";
  textContent = "";
  style = { cssText: "" };
  children: FakeElement[] = [];
  attributes = new Map<string, string>();
  constructor(readonly tagName: string) {}
  get firstChild() {
    return this.children[0] ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  removeChild(child: FakeElement) {
    this.children = this.children.filter((item) => item !== child);
  }
  appendChild(child: FakeElement) {
    this.children.push(child);
  }
}

/** Run the boot script against a minimal window, document and location. */
function boot({
  protocol = "http:",
  secure = false,
  mounted = false,
}: { protocol?: string; secure?: boolean; mounted?: boolean } = {}) {
  const listeners = new Map<string, Listener[]>();
  const root = new FakeElement("DIV");
  root.appendChild(new FakeElement("P"));
  const crypto: {
    getRandomValues(bytes: Uint8Array): Uint8Array;
    randomUUID?: () => string;
  } = {
    getRandomValues: (bytes) => randomFillSync(bytes),
    ...(secure ? { randomUUID: () => "native" } : {}),
  };
  const window = {
    crypto,
    addEventListener: (type: string, listener: Listener) =>
      listeners.set(type, [...(listeners.get(type) ?? []), listener]),
  };
  const document = {
    getElementById: (id: string) => (id === "root" ? root : null),
    querySelector: (selector: string) =>
      mounted && selector === "main[data-ready]" ? {} : null,
    createElement: (tag: string) => new FakeElement(tag.toUpperCase()),
  };
  new Function("window", "document", "location", PLAYER_BOOT_SCRIPT)(
    window,
    document,
    { protocol },
  );
  const emit = (type: string, target?: unknown) => {
    for (const listener of listeners.get(type) ?? [])
      listener({ target: target ?? window });
  };
  return { window, root, emit };
}

describe("standalone player boot script", () => {
  it("adds a version 4 randomUUID outside secure contexts only", () => {
    const insecure = boot();
    const ids = new Set(
      Array.from({ length: 64 }, () => insecure.window.crypto.randomUUID!()),
    );
    expect(ids.size).toBe(64);
    for (const id of ids)
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    expect(boot({ secure: true }).window.crypto.randomUUID!()).toBe("native");
  });

  it("replaces a blank page with a readable message when start-up fails", () => {
    const { root, emit } = boot();
    // A stylesheet or image that fails to load is not fatal.
    emit("error", new FakeElement("LINK"));
    expect(root.children.map(({ tagName }) => tagName)).toEqual(["P"]);
    emit("error");
    expect(root.children).toHaveLength(1);
    expect(root.children[0].id).toBe("orbsie-start-error");
    expect(root.children[0].attributes.get("role")).toBe("alert");
    expect(root.children[0].textContent).toBe(PLAYER_START_ERROR_MESSAGE);

    const missingBundle = boot();
    missingBundle.emit("error", new FakeElement("SCRIPT"));
    expect(missingBundle.root.children[0].id).toBe("orbsie-start-error");

    const rejected = boot();
    rejected.emit("unhandledrejection");
    expect(rejected.root.children[0].id).toBe("orbsie-start-error");
  });

  it("never touches a mounted game or the file:// instructions", () => {
    const mounted = boot({ mounted: true });
    mounted.emit("error");
    mounted.emit("unhandledrejection");
    expect(mounted.root.children.map(({ tagName }) => tagName)).toEqual(["P"]);

    const file = boot({ protocol: "file:" });
    file.emit("error", new FakeElement("SCRIPT"));
    expect(file.root.children.map(({ tagName }) => tagName)).toEqual(["P"]);
  });

  it("runs first in the exported page and cannot close its element early", () => {
    expect(PLAYER_BOOT_SCRIPT).not.toMatch(/<\/|<!--/);
    const html = playerHTML("A test world");
    expect(html.indexOf(PLAYER_BOOT_SCRIPT_TAG)).toBeGreaterThan(0);
    expect(html.indexOf(PLAYER_BOOT_SCRIPT_TAG)).toBeLessThan(
      html.indexOf('src="runtime.js"'),
    );
    expect(html.indexOf(PLAYER_BOOT_SCRIPT_TAG)).toBeLessThan(
      html.indexOf("</head>"),
    );
  });
});
