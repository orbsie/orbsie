import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { describe, expect, it } from "vitest";
import {
  TRAVERSAL_TOUCH_LABELS,
  createTraversalTouchInput,
} from "../scripts/lib/traversal-touch-input.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

/** The shared touch controls wired to a tracker as the players wire them. */
const fixture = `
import { createRoot } from "react-dom/client";
import { TouchControls } from "./src/components/touch-controls";
import { PlayerInputTracker } from "./src/lib/player-input";
const tracker = new PlayerInputTracker();
addEventListener("orbsie-input", (event) => {
  const { key, down, pointerId } = event.detail;
  tracker.setPointer(pointerId, key, down);
});
window.heldActions = () =>
  ["up", "down", "left", "right", "jump"].filter((action) => tracker.isHeld(action));
createRoot(document.getElementById("root")).render(
  <TouchControls
    className="controls"
    controller={window.touchController}
    action="Jump"
    labels={{ up: "Forward", left: "Left", down: "Back", right: "Right" }}
  />,
);
`;

async function bundleFixture() {
  const result = await build({
    stdin: { contents: fixture, loader: "tsx", resolveDir: root },
    bundle: true,
    write: false,
    outdir: "/fixture-out",
    format: "esm",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  const output = (extension: string) =>
    result.outputFiles.find((file) => file.path.endsWith(extension))?.text ??
    "";
  return { js: output(".js"), css: output(".css") };
}

describe("shared touch controls in a browser", () => {
  it("replays chorded traversal touch steps on the stick and the D-pad", async () => {
    const { js, css } = await bundleFixture();
    const browser = await chromium.launch({ headless: true });
    const results: Record<string, { keys: string[]; held: string[] }[]> = {};
    try {
      for (const controller of ["stick", "dpad"]) {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
        });
        try {
          const page = await context.newPage();
          await page.setContent(
            `<style>${css}
              .controls { position: fixed; left: 20px; right: 20px; bottom: 20px;
                display: flex; justify-content: space-between; align-items: flex-end; }
            </style><div id="root"></div>
            <script>window.touchController = ${JSON.stringify(controller)};</script>`,
          );
          await page.addScriptTag({ content: js, type: "module" });
          await page
            .getByRole("button", { name: "Forward", exact: true })
            .waitFor();
          const cdp = await context.newCDPSession(page);
          const input = createTraversalTouchInput({
            cdp,
            touchPoint: async (key: string, id: number) => {
              const label =
                TRAVERSAL_TOUCH_LABELS[
                  key as keyof typeof TRAVERSAL_TOUCH_LABELS
                ];
              const box = await page
                .getByRole("button", { name: label, exact: true })
                .boundingBox();
              if (!box) throw Error(`Missing touch control ${key}`);
              return { x: box.x + box.width / 2, y: box.y + box.height / 2, id };
            },
          });
          results[controller] = [];
          for (const keys of [["d", "w"], ["w"], ["w", " "], ["a"], []]) {
            await input.setKeys(keys);
            results[controller].push({
              keys,
              held: await page.evaluate(() =>
                (window as unknown as { heldActions(): string[] }).heldActions(),
              ),
            });
          }
          await cdp.detach().catch(() => undefined);
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
    const expected = [
      { keys: ["d", "w"], held: ["up", "right"] },
      { keys: ["w"], held: ["up"] },
      { keys: ["w", " "], held: ["up", "jump"] },
      { keys: ["a"], held: ["left"] },
      { keys: [], held: [] },
    ];
    expect(results).toEqual({ stick: expected, dpad: expected });
  }, 60_000);
});
