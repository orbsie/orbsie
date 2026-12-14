import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import sharp from "sharp";
import { PerspectiveCamera, Vector3 } from "three";
import { expandCatalogDetailAssets } from "../../src/lib/catalog-detail-family.mjs";

const keys = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  jump: "Space",
};
const assetsFile = "assets/catalog/used-assets.json";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const projectScene = ({
  messages,
  authoring,
  surfaceMaterialIndex,
  ...scene
}) => JSON.parse(JSON.stringify(scene));

export function sameCatalogLiveScene(before, after) {
  return Boolean(
    before &&
    after &&
    isDeepStrictEqual(projectScene(before), projectScene(after)),
  );
}

export function verifyCatalogLiveArchive(zip, project) {
  if (zip.byteLength > 72 * 1024 * 1024) throw Error("export-byte-limit");
  let extractedBytes = 0;
  let entries = 0;
  const names = new Set();
  const files = unzipSync(zip, {
    filter({ name, originalSize }) {
      if (
        ++entries > 900 ||
        names.has(name) ||
        !/^[\w./-]+$/.test(name) ||
        name.startsWith("/") ||
        name.split("/").includes("..")
      )
        throw Error("invalid-export-members");
      names.add(name);
      extractedBytes += originalSize;
      if (extractedBytes > 128 * 1024 * 1024)
        throw Error("expanded-export-byte-limit");
      return true;
    },
  });
  const exported = JSON.parse(strFromU8(files["project.json"]));
  assert(sameCatalogLiveScene(project, exported), "exported-revision-mismatch");
  assert(
    files["index.html"] && files["runtime.js"],
    "standalone-runtime-missing",
  );
  const refs = new Set(
    project.entities
      .filter(({ geometry }) => geometry?.kind === "asset")
      .map(({ geometry }) => geometry.assetId),
  );
  const catalog = files[assetsFile] && JSON.parse(strFromU8(files[assetsFile]));
  const exactAssets = [];
  if (catalog) {
    const sources = new Map(
      catalog.sources.map((source) => [source.sourceId, source]),
    );
    for (const asset of catalog.assets) {
      assert(refs.delete(asset.id), "unexpected-catalog-record");
      const source = sources.get(asset.sourceId);
      assert(
        source?.license && source.authorAttribution,
        "catalog-attribution-missing",
      );
      const license = files[source.license.textFile];
      assert(
        license && digest(license) === source.license.textSha256,
        "catalog-license-hash-mismatch",
      );
      for (const variant of expandCatalogDetailAssets(asset)) {
        assert(
          /^\/models\/[a-z0-9_.\/-]+\.glb$/i.test(variant.path) &&
            !variant.path.includes(".."),
          "invalid-catalog-export-path",
        );
        const bytes = files[variant.path.slice(1)];
        assert(
          bytes &&
            bytes.byteLength === variant.sizeBytes &&
            digest(bytes) === variant.sha256,
          "catalog-model-hash-mismatch",
        );
        exactAssets.push({
          id: variant.id,
          sha256: variant.sha256,
          licenseSha256: source.license.textSha256,
        });
      }
    }
  }
  assert(refs.size === 0, "catalog-export-asset-missing");
  const models = new Set();
  for (const { geometry } of project.entities) {
    if (geometry?.kind !== "generated") continue;
    const expected = geometry.model;
    assert(
      /^[a-f0-9]{64}$/.test(expected?.sha256 ?? ""),
      "missing-generated-model",
    );
    const bytes = files[`models/generated/${expected.sha256}.glb`];
    assert(
      bytes?.byteLength === expected.bytes && digest(bytes) === expected.sha256,
      "generated-model-hash-mismatch",
    );
    models.add(expected.sha256);
  }
  return {
    files,
    exactAssets,
    generatedModelHashes: [...models].sort(),
    sha256: digest(zip),
    extractedBytes,
  };
}

export async function openCatalogLiveOffline(browser, files) {
  const mime = (path) => {
    if (path.endsWith(".html")) return "text/html";
    if (path.endsWith(".js") || path.endsWith(".mjs")) return "text/javascript";
    if (path.endsWith(".css")) return "text/css";
    if (path.endsWith(".json")) return "application/json";
    if (path.endsWith(".glb")) return "model/gltf-binary";
    if (path.endsWith(".wasm")) return "application/wasm";
    if (path.endsWith(".png")) return "image/png";
    if (path.endsWith(".jpg")) return "image/jpeg";
    return "application/octet-stream";
  };
  const server = createServer((request, response) => {
    const path =
      request.url === "/" ? "index.html" : request.url.slice(1).split("?")[0];
    const bytes = Object.hasOwn(files, path) && files[path];
    if (!bytes || !["GET", "HEAD"].includes(request.method))
      return response.writeHead(404).end();
    response.writeHead(200, {
      "Content-Type": mime(path),
      "Cache-Control": "no-store",
    });
    response.end(request.method === "HEAD" ? undefined : bytes);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  let context;
  try {
    context = await browser.newContext({
      serviceWorkers: "block",
      reducedMotion: "reduce",
      viewport: { width: 1280, height: 840 },
    });
    const external = [];
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (
        url.origin !== origin ||
        !["GET", "HEAD"].includes(route.request().method()) ||
        url.pathname.startsWith("/api/")
      ) {
        external.push(url.origin);
        return route.abort();
      }
      return route.continue();
    });
    await context.addInitScript(() => {
      window.__ORBSIE_GAMEPLAY_READ_REQUESTED__ = true;
    });
    const page = await context.newPage();
    await page.goto(origin, { timeout: 20_000 });
    await page.locator('main[data-ready="true"]').waitFor({ timeout: 25_000 });
    return {
      page,
      external,
      close: async () => {
        await context.close();
        await new Promise((resolve) => server.close(resolve));
      },
    };
  } catch (error) {
    await context?.close().catch(() => {});
    await new Promise((resolve) => server.close(resolve));
    throw error;
  }
}

export const readCatalogLiveFrame = (page) =>
  page.evaluate(() => window.__ORBSIE_GAMEPLAY_READ__?.() ?? null);

async function waitForFrame(page, predicate, argument, timeout = 12_000) {
  const handle = await page.waitForFunction(predicate, argument, { timeout });
  try {
    return await handle.jsonValue();
  } finally {
    await handle.dispose();
  }
}

function scenarios(project, outcome) {
  const requirements = project.authoring?.plan?.requirements ?? [];
  return requirements
    .flatMap(({ verification, playtest }) => [
      ...(verification?.cases ?? []).flatMap((scenario) =>
        scenario.checks?.some(
          (check) => check.type === "outcome" && check.outcome === outcome,
        )
          ? [scenario.segments]
          : [],
      ),
      ...(playtest?.expected === outcome ? [playtest.segments] : []),
    ])
    .find(
      (segments) =>
        Array.isArray(segments) &&
        segments.length > 0 &&
        segments.length <= 48 &&
        segments.every(
          ({ held, frames, click }) =>
            !click &&
            Array.isArray(held) &&
            held.every((action) => Object.hasOwn(keys, action)) &&
            Number.isInteger(frames) &&
            frames >= 1 &&
            frames <= 7200,
        ) &&
        segments.reduce((total, segment) => total + segment.frames, 0) <= 7200,
    );
}

async function keyboardTrace(page, segments) {
  const samples = [];
  for (const { held, frames } of segments) {
    const down = held.map((action) => keys[action]);
    for (const key of down) await page.keyboard.down(key);
    try {
      await page.waitForTimeout(Math.ceil((frames * 1000) / 60));
    } finally {
      for (const key of down) await page.keyboard.up(key);
    }
    const frame = await readCatalogLiveFrame(page);
    samples.push({ held, frames, frame });
    if (frame?.status === "won" || frame?.status === "lost") break;
  }
  return samples;
}

async function restart(page, offline = false) {
  const previous = await readCatalogLiveFrame(page);
  await page
    .getByRole("button", {
      name: offline ? /Restart/ : "Restart game",
      exact: !offline,
    })
    .first()
    .click({ timeout: 7_000 });
  return waitForFrame(
    page,
    (previous) => {
      const value = window.__ORBSIE_GAMEPLAY_READ__?.();
      return (
        value?.reset > previous.reset &&
        value?.atMs > previous.atMs &&
        value?.status === "playing" &&
        value
      );
    },
    { reset: previous?.reset ?? -1, atMs: previous?.atMs ?? -1 },
  );
}

export async function witnessCatalogMaze(page, project, offline = false) {
  const initial = await waitForFrame(page, () => {
    const value = window.__ORBSIE_GAMEPLAY_READ__?.();
    return value?.playing && value;
  });
  await page.waitForTimeout(300);
  const neutral = await readCatalogLiveFrame(page);
  const winning = scenarios(project, "won");
  const input = await keyboardTrace(
    page,
    winning ?? [
      { held: ["up"], frames: 36 },
      { held: ["right"], frames: 36 },
    ],
  );
  const finish = input.at(-1)?.frame;
  const moved = input.some(({ frame }) =>
    (frame?.player?.position ?? []).some(
      (value, axis) => Math.abs(value - initial.player.position[axis]) > 0.08,
    ),
  );
  const win = Boolean(
    winning &&
    moved &&
    neutral?.status === "playing" &&
    finish?.status === "won" &&
    new Set(finish.collected).size >= 3,
  );
  const afterWin = await restart(page, offline).catch(() => null);
  if (offline)
    return {
      passed: win && Boolean(afterWin) && afterWin.collected.length === 0,
      initial,
      input,
      afterWin,
    };
  const losing = scenarios(project, "lost");
  let loss = null;
  if (afterWin) {
    if (losing) loss = (await keyboardTrace(page, losing)).at(-1)?.frame;
    else {
      loss = await waitForFrame(
        page,
        () => {
          const value = window.__ORBSIE_GAMEPLAY_READ__?.();
          return value?.status === "lost" && value;
        },
        null,
        90_000,
      ).catch(() => null);
    }
  }
  const afterLoss =
    loss?.status === "lost" ? await restart(page).catch(() => null) : null;
  return {
    passed:
      win &&
      afterWin?.collected.length === 0 &&
      loss?.status === "lost" &&
      afterLoss?.collected.length === 0,
    initial,
    neutral,
    input,
    afterWin,
    loss,
    afterLoss,
    hasWinningTrace: Boolean(winning),
    observedMovement: moved,
  };
}

export function catalogLampSwitch(project) {
  const pairs = new Map();
  for (const rule of project.game?.rules ?? []) {
    if (rule.trigger?.type !== "click") continue;
    for (const action of rule.actions ?? []) {
      if (action.type !== "set_light") continue;
      const key = rule.trigger.entityId + "/" + action.entityId;
      const pair = pairs.get(key) ?? {
        switchId: rule.trigger.entityId,
        lightId: action.entityId,
        off: false,
        on: false,
      };
      pair.off ||= action.intensity === 0;
      pair.on ||= action.intensity > 0;
      pairs.set(key, pair);
    }
  }
  const toggles = [...pairs.values()].filter(({ on, off }) => on && off);
  return toggles.length === 1 ? toggles[0] : undefined;
}

function planetProjection(player, width, height) {
  if (!player?.planet) return undefined;
  const { up, forward } = player.planet;
  const radial = new Vector3(...up);
  const tangent = new Vector3(...forward);
  const position = new Vector3(...player.position);
  const camera = new PerspectiveCamera(43, width / height, 0.1, 250);
  camera.up.copy(radial);
  camera.position
    .copy(position)
    .addScaledVector(radial, 6 * Math.sin(0.58))
    .addScaledVector(tangent, -6 * Math.cos(0.58));
  position.addScaledVector(radial, 0.2).addScaledVector(tangent, 0.45);
  camera.lookAt(position);
  camera.updateMatrixWorld();
  return (world) => {
    const clip = world.clone().project(camera);
    if (
      clip.z < -1 ||
      clip.z > 1 ||
      Math.abs(clip.x) >= 0.98 ||
      Math.abs(clip.y) >= 0.98
    )
      return undefined;
    return { x: ((clip.x + 1) * width) / 2, y: ((1 - clip.y) * height) / 2 };
  };
}

async function lightFrames(page, frame, project, directory, prefix) {
  const target = catalogLampSwitch(project);
  if (!target) return { passed: false, reason: "no-unambiguous-click-light" };
  const switchEntity = frame.entities.find(({ id }) => id === target.switchId);
  const emitter = frame.entities.find(({ id }) => id === target.lightId);
  const controller = project.game?.controller;
  const canvas = page.locator("canvas").first();
  const bounds = await canvas.boundingBox();
  if (!switchEntity || !emitter || !bounds || controller?.type !== "planet")
    return {
      passed: false,
      reason: "switch-or-light-projection-unavailable",
      ...target,
    };
  const projectPoint = planetProjection(
    frame.player,
    bounds.width,
    bounds.height,
  );
  const center = new Vector3(...controller.center);
  const lightDirection = new Vector3(...emitter.position)
    .sub(center)
    .normalize();
  const ground = center
    .clone()
    .addScaledVector(lightDirection, controller.radius + 0.015);
  const atSwitch = projectPoint?.(new Vector3(...switchEntity.position));
  const atGround = projectPoint?.(ground);
  if (!atSwitch || !atGround)
    return {
      passed: false,
      reason: "switch-or-ground-outside-view",
      ...target,
    };

  const image = async (label) => {
    const screenshot = await canvas.screenshot({
      path: join(directory, prefix + "-" + label + ".png"),
      timeout: 10_000,
    });
    return sharp(screenshot)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
  };
  const average = ({ data, info }) => {
    const x = Math.round((atGround.x * info.width) / bounds.width);
    const y = Math.round((atGround.y * info.height) / bounds.height);
    const extent = Math.max(3, Math.round(info.height * 0.008));
    const totals = [0, 0, 0];
    let pixels = 0;
    for (
      let row = Math.max(0, y - extent);
      row < Math.min(info.height, y + extent);
      row++
    ) {
      for (
        let col = Math.max(0, x - extent);
        col < Math.min(info.width, x + extent);
        col++
      ) {
        for (let i = 0; i < 3; i++)
          totals[i] += data[(row * info.width + col) * info.channels + i];
        pixels++;
      }
    }
    return totals.map((total) => total / pixels);
  };
  const before = average(await image("lamp-off"));
  await page.waitForTimeout(400);
  const neutral = average(await image("lamp-idle"));
  const click = () =>
    page.mouse.click(bounds.x + atSwitch.x, bounds.y + atSwitch.y);
  await click();
  await page.waitForTimeout(200);
  const on = average(await image("lamp-on"));
  await click();
  await page.waitForTimeout(200);
  const off = average(await image("lamp-off-again"));
  const stationary = (await readCatalogLiveFrame(page))?.player?.position;
  const maxDelta = (left, right) =>
    Math.max(...left.map((value, index) => Math.abs(value - right[index])));
  const gain = (on[0] + on[1] + on[2] - before[0] - before[1] - before[2]) / 3;
  return {
    passed: Boolean(
      stationary &&
      maxDelta(stationary, frame.player.position) < 0.02 &&
      maxDelta(before, neutral) < 4 &&
      gain > 6 &&
      maxDelta(before, off) < 6,
    ),
    ...target,
    atSwitch,
    atGround,
    before,
    neutral,
    on,
    off,
    gain,
  };
}

export async function witnessCatalogPlanet(
  page,
  project,
  directory,
  prefix,
  offline = false,
) {
  const controller = project.game?.controller;
  if (controller?.type !== "planet")
    return { passed: false, reason: "planet-controller-missing" };
  const initial = await waitForFrame(page, () => {
    const value = window.__ORBSIE_GAMEPLAY_READ__?.();
    return value?.playing && value?.player.planet && value;
  });
  const light = await lightFrames(page, initial, project, directory, prefix);
  const origin = new Vector3(...initial.player.planet.up);
  let previous = origin;
  let sweep = 0;
  let passedAntipode = false;
  let returned = false;
  let radialError = 0;
  const samples = [];
  const maximum = Math.min(90_000, Math.max(18_000, controller.radius * 4200));
  const end = performance.now() + maximum;
  await page.keyboard.down("ArrowUp");
  try {
    while (performance.now() < end) {
      await page.waitForTimeout(180);
      const frame = await readCatalogLiveFrame(page);
      if (!frame?.player.planet) break;
      const up = new Vector3(...frame.player.planet.up);
      sweep += up.angleTo(previous);
      previous = up;
      const dot = up.dot(origin);
      passedAntipode ||= dot < -0.95;
      radialError = Math.max(
        radialError,
        Math.abs(
          new Vector3(...frame.player.position).distanceTo(
            new Vector3(...controller.center),
          ) -
            controller.radius -
            0.42,
        ),
      );
      samples.push({
        position: frame.player.position,
        up: up.toArray(),
        grounded: frame.player.planet.grounded,
      });
      if (passedAntipode && dot > 0.992 && sweep > 6.05) {
        returned = true;
        break;
      }
    }
  } finally {
    await page.keyboard.up("ArrowUp");
  }
  const replay = await restart(page, offline).catch(() => null);
  return {
    passed: light.passed && returned && radialError < 0.08 && Boolean(replay),
    light,
    orbit: { passedAntipode, returned, radialError, radians: sweep, samples },
    replay,
  };
}

export function catalogFollowUpEvidence(slot, before, after) {
  const prior = new Map(before.entities.map((entity) => [entity.id, entity]));
  const next = new Map(after.entities.map((entity) => [entity.id, entity]));
  const ids = new Set([...prior.keys(), ...next.keys()]);
  const changed = [...ids]
    .filter((id) => !isDeepStrictEqual(prior.get(id), next.get(id)))
    .map((id) => ({ id, before: prior.get(id), after: next.get(id) }));
  const controllerPreserved = isDeepStrictEqual(
    before.game?.controller,
    after.game?.controller,
  );
  const rulesPreserved = (before.game?.rules ?? []).every((rule) =>
    (after.game?.rules ?? []).some((candidate) =>
      isDeepStrictEqual(candidate, rule),
    ),
  );
  const attached = (project) =>
    project.entities
      .filter(({ attachment }) => attachment)
      .map(({ id, attachment }) => [id, attachment]);
  const attachmentsPreserved = isDeepStrictEqual(
    attached(before),
    attached(after),
  );
  const lampId = catalogLampSwitch(before)?.lightId;
  const scopeCandidates =
    changed.length > 0 &&
    (slot.journey === "maze"
      ? changed.every(
          ({ before, after }) =>
            before && after && /exit|arch|gate/i.test(before.label),
        )
      : changed.every(
          ({ before, after }) =>
            before &&
            after &&
            (/scarf|shawl|prince|stargazer/i.test(before.label) ||
              before.id === lampId),
        ));
  // Full semantic change and preservation checks remain in the review rubric.
  return {
    status:
      controllerPreserved && attachmentsPreserved && scopeCandidates
        ? "manual-review-required"
        : "scope-regression",
    changed,
    controllerPreserved,
    rulesPreserved,
    attachmentsPreserved,
  };
}
