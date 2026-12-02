import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium, firefox, webkit } from "@playwright/test";
import { build } from "esbuild";

const browserName = process.argv[2] ?? "chromium";
const browserTypes = new Map(Object.entries({ chromium, firefox, webkit }));
const browserType = browserTypes.get(browserName);
if (!browserType) throw new Error(`Unsupported browser "${browserName}".`);

const { outputFiles } = await build({
  entryPoints: ["tests/fixtures/game-rigid-body-door.ts"],
  bundle: true,
  format: "esm",
  minify: true,
  platform: "browser",
  write: false,
});
const bundle = outputFiles[0].contents;
const temporary = await mkdtemp(join(tmpdir(), "orbsie-rapier-"));
let server;
let browser;
try {
  const fixture = join(temporary, "fixture.mjs");
  await writeFile(fixture, bundle);
  const { runDoorFixture } = await import(pathToFileURL(fixture));
  const expected = await runDoorFixture();
  assert.deepEqual(
    expected.restored,
    expected.original.slice(expected.restored[0].tick),
  );

  server = createServer((request, response) => {
    if (request.url === "/fixture.mjs") {
      response
        .writeHead(200, { "Content-Type": "text/javascript" })
        .end(bundle);
    } else if (request.url === "/") {
      response
        .writeHead(200, { "Content-Type": "text/html" })
        .end(
          "<!doctype html><html lang='en'><title>Orbsie physics check</title></html>",
        );
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await browserType.launch();
  const page = await browser.newPage();
  const failures = [];
  const externalRequests = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (new URL(url).origin === origin) return route.continue();
    externalRequests.push(url);
    return route.abort();
  });
  await page.addInitScript(() => {
    window.wasmInstantiations = 0;
    const instantiate = WebAssembly.instantiate;
    WebAssembly.instantiate = function (...args) {
      window.wasmInstantiations++;
      return instantiate.apply(WebAssembly, args);
    };
  });
  await page.goto(origin);
  const actual = await page.evaluate(async () => {
    const start = performance.now();
    const { runDoorFixture } = await import("/fixture.mjs");
    const trace = await runDoorFixture();
    return {
      trace: JSON.stringify(trace),
      wasmInstantiations: window.wasmInstantiations,
      durationMs: Math.round(performance.now() - start),
    };
  });
  assert.deepEqual(failures, []);
  assert.deepEqual(externalRequests, []);
  assert.ok(
    actual.wasmInstantiations > 0,
    "The browser instantiated Rapier WASM.",
  );
  assert.equal(actual.trace, JSON.stringify(expected));

  const transitions = expected.original.flatMap(({ tick, events }) =>
    events.map((event) => ({ ...event, tick })),
  );
  const doorContact = transitions.find(
    ({ kind, transition, firstId, secondId }) =>
      kind === "contact" &&
      transition === "begin" &&
      firstId === "ball" &&
      secondId === "door",
  );
  const exit = transitions.filter(
    ({ kind, firstId, secondId }) =>
      kind === "sensor" && firstId === "ball" && secondId === "exit-sensor",
  );
  assert.ok(doorContact);
  assert.deepEqual(
    exit.map(({ transition }) => transition),
    ["begin", "end"],
  );
  assert.ok(doorContact.tick < exit[0].tick);
  const doorRotation = expected.original[exit[0].tick].bodies.find(
    ({ id }) => id === "door",
  ).rotation;
  assert.ok(Math.abs(doorRotation[1]) > 0.45);

  console.log(
    JSON.stringify(
      {
        browser: `${browserName} ${browser.version()}`,
        node: process.version,
        ticks: expected.original.at(-1).tick,
        checkpointTick: expected.restored[0].tick,
        doorContactTick: doorContact.tick,
        doorRotationAtSensorEnter: doorRotation,
        sensorEnterTick: exit[0].tick,
        sensorExitTick: exit[1].tick,
        nodeBrowserTraceSha256: createHash("sha256")
          .update(actual.trace)
          .digest("hex"),
        wasmInstantiations: actual.wasmInstantiations,
        browserFixtureBundleBytes: bundle.length,
        browserFixtureBundleGzipBytes: gzipSync(bundle).byteLength,
        browserFixtureDurationMs: actual.durationMs,
        externalRequests: externalRequests.length,
        inferenceCalls: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await rm(temporary, { recursive: true, force: true });
}
