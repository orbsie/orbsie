import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { playerHTML, zipWorldFiles } from "../src/lib/export";

function runInlineScript(html: string, protocol: string) {
  const script = html.match(/<script>([^<]*)<\/script>/)?.[1];
  expect(script).toBeTruthy();
  const help = { hidden: true };
  new Function("location", "document", script!)(
    { protocol },
    {
      getElementById: (id: string) =>
        id === "orbsie-file-help" ? help : null,
    },
  );
  return help;
}

describe("standalone player HTML", () => {
  it("opts into the full viewport so safe-area CSS can protect controls", () => {
    expect(playerHTML("A test world")).toContain(
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
    );
  });

  it("explains how to serve the game when opened from a file", () => {
    const html = playerHTML('Moss & "Stone" <World>');

    expect(html).toContain('<div id="root"><div id="orbsie-file-help" hidden');
    expect(html).toContain("npx serve");
    expect(html).toContain("<title>Moss  Stone World — Orbsie</title>");
    expect(html).not.toMatch(/<World>|"Stone"/);
    // The help stays hidden when served, and only appears for file://.
    expect(runInlineScript(html, "https:").hidden).toBe(true);
    expect(runInlineScript(html, "file:").hidden).toBe(false);
    // The module entry still loads after the help markup.
    expect(html.indexOf('src="runtime.js"')).toBeGreaterThan(
      html.indexOf("orbsie-file-help"),
    );
  });
});

describe("world ZIP export", () => {
  it("round-trips every file and stores already-compressed models", async () => {
    const big = new Uint8Array(400_000).map((_, index) => index % 251);
    const glb = new Uint8Array(1_000).map((_, index) => (index * 7) % 256);
    const original = big.slice();
    const blob = await zipWorldFiles({
      "index.html": new TextEncoder().encode("<!doctype html>"),
      "runtime.js": big,
      "models/a.glb": glb,
      "materials/b.pbr": glb,
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const files = unzipSync(bytes);

    expect(strFromU8(files["index.html"])).toBe("<!doctype html>");
    expect(files["runtime.js"]).toEqual(original);
    expect(files["models/a.glb"]).toEqual(glb);
    // The caller's buffers stay usable after worker compression.
    expect(big).toEqual(original);
    expect(blob.type).toBe("application/zip");

    // Central directory: compression method 0 (stored) for GLB and .pbr.
    const methods = new Map<string, number>();
    const view = new DataView(bytes.buffer);
    let end = bytes.length - 22;
    while (end > 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
    let offset = view.getUint32(end + 16, true);
    for (let entry = view.getUint16(end + 10, true); entry > 0; entry -= 1) {
      expect(view.getUint32(offset, true)).toBe(0x02014b50);
      const nameLength = view.getUint16(offset + 28, true);
      const name = strFromU8(
        bytes.subarray(offset + 46, offset + 46 + nameLength),
      );
      methods.set(name, view.getUint16(offset + 10, true));
      offset +=
        46 +
        nameLength +
        view.getUint16(offset + 30, true) +
        view.getUint16(offset + 32, true);
    }
    expect(methods.get("models/a.glb")).toBe(0);
    expect(methods.get("materials/b.pbr")).toBe(0);
    expect(methods.get("runtime.js")).toBe(8);
  });
});
