import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium } from "@playwright/test";

const evidence = process.argv[2];
const sourceIds = process.argv.slice(3);
if (!evidence || !sourceIds.length)
  throw Error(
    "Specify a new evidence directory and one or more catalog source IDs.",
  );
const origin = new URL(process.env.TEST_URL ?? "http://localhost:3173").origin;
const allAngles = process.env.ORBSIE_CATALOG_REVIEW_ANGLES === "1";
const manifest = JSON.parse(
  await readFile(
    process.env.ORBSIE_CATALOG_EVIDENCE_MANIFEST ??
      "assets/catalog/manifest.json",
    "utf8",
  ),
);
const sources = sourceIds.map((id) => {
  const assets = manifest.assets.filter((asset) => asset.sourceId === id);
  assert(assets.length, `Unknown or empty source ${id}`);
  return { id, assets };
});
const hasArticulation = sources.some(({ assets }) =>
  assets.some(({ runtimeProfile }) => Boolean(runtimeProfile)),
);
const html = `<!doctype html><title>Catalog asset review</title><style>
body{background:#f0f4f7;color:#243743;font:14px system-ui,sans-serif;margin:16px}
#sheet{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
figure{margin:0;background:white;border:1px solid #d6e2ea;min-height:120px}
img{display:block;width:100%;aspect-ratio:5/3;object-fit:contain}
figcaption{padding:4px 8px 8px}
</style><h1 id="source"></h1><main id="sheet"></main><script src="/__catalog_review.js"></script>`;
const { outputFiles } = await build({
  stdin: {
    contents: `
      export * from "three";
      export { applyCatalogSurface, catalogAssetMaterialSide, createAssetDataTexture, createCatalogSurface } from "./src/lib/asset-texture";
      export { applyCatalogReflections } from "./src/lib/catalog-reflections";
      export { reconstructAssetGeometry } from "./src/lib/asset-geometry-queue";
      ${hasArticulation ? 'export { prepareCatalogArticulation } from "./src/lib/catalog-articulation";' : ""}
    `,
    resolveDir: process.cwd(),
  },
  platform: "browser",
  bundle: true,
  globalName: "CatalogReview",
  format: "iife",
  write: false,
});
await mkdir(evidence);
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const pages = [];
const errors = [];
const external = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 900 },
    serviceWorkers: "block",
  });
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      external.push(url.origin);
      return route.abort();
    }
    if (url.pathname === "/__catalog_review")
      return route.fulfill({ contentType: "text/html", body: html });
    if (url.pathname === "/__catalog_review.js")
      return route.fulfill({
        contentType: "text/javascript",
        body: outputFiles[0].text,
      });
    return route.continue();
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  for (const { id, assets } of sources) {
    await page.goto(`${origin}/__catalog_review`);
    const results = await page.evaluate(
      async ({ id, assets, allAngles }) => {
        const THREE = window.CatalogReview;
        const worker = new Worker("/player/asset-standalone-worker.js", {
          type: "module",
        });
        const renderer = new THREE.WebGLRenderer({
          alpha: true,
          antialias: true,
        });
        renderer.setSize(230, 138);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        const scene = new THREE.Scene();
        const camera = new THREE.OrthographicCamera(
          -1.85,
          1.85,
          1.11,
          -1.11,
          0.1,
          100,
        );
        const light = new THREE.DirectionalLight(0xffffff, 2.0);
        light.position.set(2, 4, 3);
        scene.add(light, new THREE.HemisphereLight(0xeaf5ff, 0x949399, 2.2));
        document.querySelector("#source").textContent = id;
        const results = [];
        try {
          for (const asset of assets) {
            const response = await fetch(asset.path);
            if (!response.ok)
              throw Error(
                `${asset.id} could not be fetched: ${response.status}`,
              );
            const bytes = await response.arrayBuffer();
            const start = performance.now();
            const prepared = asset.runtimeProfile
              ? await (async () => {
                  const digest = new Uint8Array(
                    await crypto.subtle.digest("SHA-256", bytes),
                  );
                  const hex = Array.from(digest, (part) =>
                    part.toString(16).padStart(2, "0"),
                  ).join("");
                  if (
                    hex !== asset.sha256 ||
                    bytes.byteLength !== asset.sizeBytes
                  )
                    throw Error(
                      `${asset.id} does not match its admitted bytes.`,
                    );
                  return THREE.prepareCatalogArticulation(
                    new Uint8Array(bytes),
                    asset,
                    65_000,
                    6 * 1024 * 1024,
                  );
                })()
              : THREE.reconstructAssetGeometry(
                  (
                    await new Promise((resolve, reject) => {
                      const timer = setTimeout(
                        () => reject(Error(`${asset.id} decode timed out`)),
                        10_000,
                      );
                      worker.onmessage = ({ data }) => {
                        clearTimeout(timer);
                        if (data.error)
                          reject(Error(`${asset.id}: ${data.error}`));
                        else resolve(data);
                      };
                      worker.onerror = (event) => {
                        clearTimeout(timer);
                        reject(Error(`${asset.id}: ${event.message}`));
                      };
                      worker.postMessage(
                        {
                          bytes,
                          id: asset.id,
                          asset,
                          maxAssetBytes: 2 * 1024 * 1024,
                          maxVertices: 65_000,
                          maxGeometryBytes: 6 * 1024 * 1024,
                          verifyManifest: true,
                        },
                        [bytes],
                      );
                    })
                  ).decoded,
                );
            const decodeMs = performance.now() - start;
            const { geometry, baseColorTexture, surface } = prepared;
            const box = geometry.boundingBox;
            const center = box.getCenter(new THREE.Vector3());
            const radius = box.getSize(new THREE.Vector3()).length() * 0.5;
            const map = baseColorTexture
              ? THREE.createAssetDataTexture(baseColorTexture)
              : null;
            const material = new THREE.MeshStandardMaterial({
              vertexColors: true,
              map,
              side: THREE.catalogAssetMaterialSide(geometry),
            });
            const maps = surface
              ? THREE.createCatalogSurface(surface)
              : undefined;
            THREE.applyCatalogSurface(material, maps);
            THREE.applyCatalogReflections(material);
            const mesh = new THREE.Mesh(geometry, material);
            mesh.scale.setScalar(1 / radius);
            mesh.position.copy(center).multiplyScalar(-1 / radius);
            scene.add(mesh);
            const figure = document.createElement("figure");
            const angles = allAngles
              ? [
                  [3, 2.5, 4],
                  [0, 1.25, 4],
                  [0, 1.25, -4],
                ]
              : [[3, 2.5, 4]];
            const appendAngle = async (angle) => {
              camera.position.set(...angle);
              camera.lookAt(0, 0, 0);
              renderer.render(scene, camera);
              const img = document.createElement("img");
              img.alt = asset.label;
              img.src = renderer.domElement.toDataURL();
              await img.decode();
              figure.append(img);
            };
            for (const angle of angles) await appendAngle(angle);
            let motion;
            if (prepared.articulation) {
              const instance = prepared.articulation.createInstance();
              const clip =
                asset.runtimeProfile.clips.find(({ name }) =>
                  /walk|run/i.test(name),
                ) ?? asset.runtimeProfile.clips[0];
              const positions = geometry.getAttribute("position").array;
              try {
                instance.sample(geometry, clip.id, 0);
                const initial = positions.slice();
                const samples = [0.23, 0.61];
                let maxDelta = 0;
                for (const time of samples) {
                  instance.sample(
                    geometry,
                    clip.id,
                    time * clip.durationSeconds,
                  );
                  for (let i = 0; i < positions.length; i++)
                    maxDelta = Math.max(
                      maxDelta,
                      Math.abs(positions[i] - initial[i]),
                    );
                  await appendAngle(angles[0]);
                }
                if (!(maxDelta > 0.00001))
                  throw Error(
                    `${asset.id} clip ${clip.name} did not move the model.`,
                  );
                motion = {
                  clipId: clip.id,
                  clipName: clip.name,
                  samples: samples.length,
                  maxDelta,
                };
              } finally {
                instance.dispose();
                prepared.articulation.dispose();
              }
            }
            const caption = document.createElement("figcaption");
            caption.textContent = asset.label;
            figure.append(caption);
            document.querySelector("#sheet").append(figure);
            results.push({
              id: asset.id,
              sha256: asset.sha256,
              vertices: geometry.getAttribute("position").count,
              texture: map ? [map.image.width, map.image.height] : null,
              views: angles.length,
              ...(motion ? { motion } : {}),
              doubleSided: material.side === THREE.DoubleSide,
              normalTexture: maps?.normal
                ? [maps.normal.image.width, maps.normal.image.height]
                : null,
              packedTexture: maps?.packed
                ? [maps.packed.image.width, maps.packed.image.height]
                : null,
              decodeMs: Number(decodeMs.toFixed(2)),
            });
            scene.remove(mesh);
            geometry.dispose();
            material.dispose();
            map?.dispose();
            maps?.normal?.dispose();
            maps?.packed?.dispose();
          }
          return results;
        } finally {
          worker.terminate();
          renderer.dispose();
          renderer.forceContextLoss();
        }
      },
      { id, assets, allAngles },
    );
    assert.equal(results.length, assets.length);
    assert(results.every(({ vertices }) => vertices > 0 && vertices <= 65_000));
    await page.screenshot({
      path: join(evidence, `${id}.png`),
      fullPage: true,
    });
    pages.push({ id, results });
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  await writeFile(
    join(evidence, "report.json"),
    JSON.stringify({ origin, pages, errors, external }, null, 2) + "\n",
  );
  console.log(
    `Verified and rendered ${pages.reduce((count, { results }) => count + results.length, 0)} catalog models at ${origin}.`,
  );
} finally {
  await browser.close();
}
