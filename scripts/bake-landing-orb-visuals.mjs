import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const result = await build({
  stdin: {
    contents: `
import * as THREE from "three";
import { LANDING_ORB_THEMES } from "./src/lib/landing-orb-themes";
import { landingOrbArt } from "./src/lib/landing-orb-art";
import { landingOrbGeometry, orbLandmarkGeometry, orbLandmarkMatrix, orbLandmarkRoughness } from "./src/lib/landing-orb-geometry";
import { LANDING_ORB_PORTRAIT_DIRECTORY, ORB_DAYLIGHT, ORB_MAP_WIDTH, ORB_MAP_HEIGHT, ORB_PORTRAIT_HALF_EXTENT, ORB_PORTRAIT_PREVIEW_SIZE, ORB_PORTRAIT_FULL_SIZE, landingOrbVisualBase } from "./src/lib/landing-orb-visuals";

function maps(theme, art) {
  const width = ORB_MAP_WIDTH, height = ORB_MAP_HEIGHT;
  const surface = document.createElement("canvas");
  const normal = document.createElement("canvas");
  surface.width = normal.width = width;
  surface.height = normal.height = height;
  const colorContext = surface.getContext("2d");
  const normalContext = normal.getContext("2d");
  const colors = colorContext.createImageData(width, height);
  const normals = normalContext.createImageData(width, height);
  const heights = new Float32Array(width * height);
  for (let row = 0; row < height; row++) {
    const theta = Math.PI * (row + 0.5) / height;
    const ring = Math.sin(theta);
    const y = Math.cos(theta);
    for (let column = 0; column < width; column++) {
      const phi = 2 * Math.PI * (column + 0.5) / width;
      const { color, bump = 0.5 } = art.surface(-Math.cos(phi) * ring, y, Math.sin(phi) * ring, theme);
      const index = row * width + column;
      colors.data.set([color[0], color[1], color[2], 255], index * 4);
      heights[index] = bump;
    }
  }
  const sample = (row, column) => heights[
    Math.max(0, Math.min(height - 1, row)) * width + (column + width) % width
  ];
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const x = (sample(row, column - 1) - sample(row, column + 1)) * (width / 1024 * 3.2);
      const y = (sample(row + 1, column) - sample(row - 1, column)) * (width / 1024 * 3.2);
      const scale = 127.5 / Math.hypot(x, y, 1);
      normals.data.set([127.5 + x * scale, 127.5 + y * scale, 127.5 + scale, 255], (row * width + column) * 4);
    }
  }
  colorContext.putImageData(colors, 0, 0);
  normalContext.putImageData(normals, 0, 0);
  return { surface, normal };
}

window.landingOrbIds = LANDING_ORB_THEMES.map(({ id }) => id);
window.landingOrbPortraitDirectory = LANDING_ORB_PORTRAIT_DIRECTORY;
window.renderLandingOrb = async ({id, portraitsOnly}) => {
  const theme = LANDING_ORB_THEMES.find((entry) => entry.id === id);
  const art = theme && landingOrbArt(theme);
  if (!theme || !art || !landingOrbVisualBase(id)) throw Error("Expected a detailed landing theme.");
  const base = landingOrbVisualBase(id);
  const { surface, normal } = portraitsOnly ? {} : maps(theme, art);
  const loader = new THREE.TextureLoader();
  const [map, normalMap] = surface && normal
    ? [new THREE.CanvasTexture(surface), new THREE.CanvasTexture(normal)]
    : await Promise.all([
        loader.loadAsync(base + "-surface.webp"),
        loader.loadAsync(base + "-normal.webp"),
      ]);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  normalMap.wrapS = THREE.RepeatWrapping;

  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, ORB_DAYLIGHT.ambient));
  scene.add(new THREE.HemisphereLight(ORB_DAYLIGHT.sky, art.fill, ORB_DAYLIGHT.hemisphere));
  const key = new THREE.DirectionalLight(ORB_DAYLIGHT.keyColor, ORB_DAYLIGHT.key);
  key.position.set(...ORB_DAYLIGHT.keyPosition);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = ORB_DAYLIGHT.shadowBias;
  key.shadow.normalBias = ORB_DAYLIGHT.shadowNormalBias;
  key.shadow.radius = ORB_DAYLIGHT.shadowRadius;
  const extent = ORB_DAYLIGHT.shadowExtent;
  Object.assign(key.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent });
  key.shadow.camera.updateProjectionMatrix();
  scene.add(key);
  const sphere = new THREE.Mesh(
    landingOrbGeometry(theme, art, true),
    new THREE.MeshStandardMaterial({
      map, normalMap, normalScale: new THREE.Vector2(0.59, 0.59),
      roughness: art.roughness, metalness: art.metalness ?? 0.04,
    }),
  );
  sphere.receiveShadow = true;
  scene.add(sphere);
  const batches = new Map();
  for (const landmark of art.landmarks) {
    const key = [landmark.shape, Boolean(landmark.showcase), Boolean(landmark.light), Boolean(landmark.castsShadow)].join(":");
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(landmark);
  }
  for (const landmarks of batches.values()) {
    const first = landmarks[0];
    const geometry = orbLandmarkGeometry(first.shape, false, first.showcase);
    const material = first.light
      ? new THREE.MeshBasicMaterial({ vertexColors: true })
      : new THREE.MeshStandardMaterial({
          roughness: orbLandmarkRoughness(first.shape),
          vertexColors: true,
        });
    const batch = new THREE.InstancedMesh(geometry, material, landmarks.length);
    batch.castShadow = batch.receiveShadow = Boolean(first.castsShadow);
    for (const [index, landmark] of landmarks.entries()) {
      batch.setMatrixAt(index, orbLandmarkMatrix(landmark, theme, art));
      batch.setColorAt(index, new THREE.Color(landmark.color));
    }
    scene.add(batch);
  }

  const portraitExtent = ORB_PORTRAIT_HALF_EXTENT;
  const camera = new THREE.OrthographicCamera(-portraitExtent, portraitExtent, portraitExtent, -portraitExtent, 0.1, 40);
  camera.position.set(0, 0, 14);
  camera.lookAt(0, 0, 0);
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(0x000000, 0);
  renderer.setSize(ORB_PORTRAIT_FULL_SIZE, ORB_PORTRAIT_FULL_SIZE);
  renderer.render(scene, camera);
  const portrait = renderer.domElement;
  const small = document.createElement("canvas");
  small.width = small.height = ORB_PORTRAIT_PREVIEW_SIZE;
  const downsample = small.getContext("2d");
  downsample.imageSmoothingQuality = "high";
  downsample.drawImage(portrait, 0, 0, ORB_PORTRAIT_PREVIEW_SIZE, ORB_PORTRAIT_PREVIEW_SIZE);
  const encoded = {
    ...(surface && normal ? {
      surface: surface.toDataURL("image/webp", 0.90),
      normal: normal.toDataURL("image/webp", 0.89),
    } : {}),
    ["portrait-" + ORB_PORTRAIT_PREVIEW_SIZE]: small.toDataURL("image/webp", 0.90),
    ["portrait-" + ORB_PORTRAIT_FULL_SIZE]: portrait.toDataURL("image/webp", 0.90),
  };
  for (const mesh of scene.children) if (mesh.isMesh) {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  map.dispose();
  normalMap.dispose();
  key.shadow.dispose();
  renderer.dispose();
  renderer.forceContextLoss();
  return encoded;
};
`,
    resolveDir: process.cwd(),
    loader: "js",
  },
  bundle: true,
  write: false,
  format: "iife",
});

const server = createServer(async (request, response) => {
  if (
    /^\/landing-art\/v3\/[a-z-]+-(surface|normal)\.webp$/.test(
      request.url ?? "",
    )
  ) {
    try {
      const bytes = await readFile(
        resolve(process.cwd(), "public" + request.url),
      );
      response.writeHead(200, { "content-type": "image/webp" }).end(bytes);
    } catch {
      response.writeHead(404).end();
    }
    return;
  }
  if (request.url === "/fixture.js")
    response
      .writeHead(200, { "content-type": "text/javascript" })
      .end(result.outputFiles[0].contents);
  else
    response
      .writeHead(200, { "content-type": "text/html" })
      .end('<!doctype html><script src="/fixture.js"></script>');
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
try {
  const args = process.argv.slice(2);
  const portraitsOnly = args.includes("--portraits-only");
  const [output, ...requested] = args.filter(
    (value) => value !== "--portraits-only",
  );
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const { ids, directory } = await page.evaluate(() => ({
    ids: window.landingOrbIds,
    directory: window.landingOrbPortraitDirectory,
  }));
  const folder = resolve(output ?? `public${directory}`);
  await mkdir(folder, { recursive: true });
  if (requested.some((id) => !ids.includes(id)))
    throw Error("An unknown landing theme was selected.");
  for (const id of requested.length ? requested : ids) {
    const files = await page.evaluate(
      (options) => window.renderLandingOrb(options),
      { id, portraitsOnly },
    );
    for (const [kind, data] of Object.entries(files)) {
      if (!data.startsWith("data:image/webp;base64,"))
        throw Error("WebP encoding unavailable.");
      const bytes = Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
      await writeFile(resolve(folder, `${id}-${kind}.webp`), bytes);
      console.log(id, kind, bytes.length);
    }
  }
} finally {
  await browser.close();
  server.close();
}
