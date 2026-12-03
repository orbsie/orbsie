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
import { compactOrbLandmark, landingOrbGeometry, orbLandmarkGeometry, orbLandmarkMaterial, orbLandmarkMatrix } from "./src/lib/landing-orb-geometry";
import {
  createOrbCloudTexture,
  createOrbEnvironmentTexture,
  ORB_ATMOSPHERE_FRAGMENT_SHADER,
  ORB_ATMOSPHERE_VERTEX_SHADER,
  ORB_RING_FRAGMENT_SHADER,
  ORB_RING_VERTEX_SHADER,
  ORB_SUN_DIRECTION,
} from "./src/lib/landing-orb-environment";
import { LANDING_ORB_PORTRAIT_DIRECTORY, ORB_DAYLIGHT, ORB_MAP_WIDTH, ORB_MAP_HEIGHT, ORB_PORTRAIT_HALF_EXTENT, ORB_PORTRAIT_PREVIEW_SIZE, ORB_PORTRAIT_FULL_SIZE, landingOrbVisualBase } from "./src/lib/landing-orb-visuals";

const PLANET_RINGS = [
  [3.4, 3.55, "#f0d3d5", "#dfb8be", 0.74],
  [3.66, 4.05, "#c9b5da", "#a994bd", 0.64],
  [4.12, 4.34, "#ffebbd", "#f2cf92", 0.84],
  [4.42, 4.66, "#d2c4e3", "#b4a4ca", 0.6],
];

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function maps(theme, art) {
  const width = ORB_MAP_WIDTH, height = ORB_MAP_HEIGHT;
  const surface = document.createElement("canvas");
  const normal = document.createElement("canvas");
  const orm = document.createElement("canvas");
  const emissive = art.hasEmissive ? document.createElement("canvas") : undefined;
  surface.width = normal.width = orm.width = width;
  surface.height = normal.height = orm.height = height;
  if (emissive) {
    emissive.width = width;
    emissive.height = height;
  }
  const colorContext = surface.getContext("2d");
  const normalContext = normal.getContext("2d");
  const ormContext = orm.getContext("2d");
  const emissiveContext = emissive?.getContext("2d");
  const colors = colorContext.createImageData(width, height);
  const normals = normalContext.createImageData(width, height);
  const ormData = ormContext.createImageData(width, height);
  const emissiveData = emissiveContext?.createImageData(width, height);
  const heights = new Float32Array(width * height);
  const aoBuffer = new Float32Array(width * height);
  const roughBuffer = new Float32Array(width * height);
  const metalBuffer = new Float32Array(width * height);

  // Precompute grounded landmark footprints for baked contact AO on the globe surface.
  const footprints = [];
  for (const landmark of art.landmarks) {
    if (landmark.lift > 0.035 || landmark.drift || landmark.light) continue;
    const len = Math.hypot(landmark.direction[0], landmark.direction[1], landmark.direction[2]) || 1;
    const dx = landmark.direction[0] / len;
    const dy = landmark.direction[1] / len;
    const dz = landmark.direction[2] / len;
    const radius = Math.max(landmark.scale[0], landmark.scale[2]) * (landmark.showcase ? 0.95 : 0.72);
    const strength = landmark.showcase ? 0.42 : landmark.castsShadow ? 0.34 : 0.22;
    footprints.push({ dx, dy, dz, radius, strength });
  }

  for (let row = 0; row < height; row++) {
    const theta = Math.PI * (row + 0.5) / height;
    const ring = Math.sin(theta);
    const y = Math.cos(theta);
    for (let column = 0; column < width; column++) {
      const phi = 2 * Math.PI * (column + 0.5) / width;
      const sx = -Math.cos(phi) * ring;
      const sz = Math.sin(phi) * ring;
      const sample = art.surface(sx, y, sz, theme);
      const { color, bump = 0.5 } = sample;
      const index = row * width + column;
      colors.data.set([clampByte(color[0]), clampByte(color[1]), clampByte(color[2]), 255], index * 4);
      heights[index] = bump;
      aoBuffer[index] = sample.ao ?? 1.0;
      roughBuffer[index] = sample.roughness ?? art.roughness;
      metalBuffer[index] = sample.metalness ?? (art.metalness ?? 0.04);
      if (emissiveData) {
        const em = sample.emissive ?? [0, 0, 0];
        emissiveData.data.set([clampByte(em[0]), clampByte(em[1]), clampByte(em[2]), 255], index * 4);
      }
    }
  }

  // Stamp subtle contact-AO halos into aoBuffer beneath grounded landmarks.
  for (const fp of footprints) {
    const thetaC = Math.acos(Math.max(-1, Math.min(1, fp.dy)));
    const phiC = ((Math.atan2(fp.dz, -fp.dx) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const rowSpan = Math.ceil((fp.radius / Math.PI) * height) + 2;
    const centerRow = Math.floor((thetaC / Math.PI) * height);
    const sinC = Math.max(0.15, Math.sin(thetaC));
    const colSpan = Math.min(Math.floor(width / 2), Math.ceil((fp.radius / (2 * Math.PI * sinC)) * width) + 2);
    const centerCol = Math.floor((phiC / (2 * Math.PI)) * width);
    const rSq = fp.radius * fp.radius;
    for (let dr = -rowSpan; dr <= rowSpan; dr++) {
      const row = centerRow + dr;
      if (row < 0 || row >= height) continue;
      const theta = Math.PI * (row + 0.5) / height;
      const ring = Math.sin(theta);
      const y = Math.cos(theta);
      for (let dc = -colSpan; dc <= colSpan; dc++) {
        const col = (centerCol + dc + width) % width;
        const phi = 2 * Math.PI * (col + 0.5) / width;
        const sx = -Math.cos(phi) * ring;
        const sz = Math.sin(phi) * ring;
        const distSq = (sx - fp.dx) ** 2 + (y - fp.dy) ** 2 + (sz - fp.dz) ** 2;
        if (distSq >= rSq) continue;
        const falloff = 1 - Math.sqrt(distSq) / fp.radius;
        const smooth = falloff * falloff * (3 - 2 * falloff);
        const index = row * width + col;
        aoBuffer[index] *= 1 - fp.strength * smooth;
      }
    }
  }

  const sampleH = (row, column) => heights[
    Math.max(0, Math.min(height - 1, row)) * width + (column + width) % width
  ];
  for (let row = 0; row < height; row++) {
    const theta = Math.PI * (row + 0.5) / height;
    const poleScale = 1 / Math.max(0.18, Math.sin(theta));
    const strength = (width / 1024) * 3.4;
    for (let column = 0; column < width; column++) {
      const dx = (sampleH(row, column - 1) - sampleH(row, column + 1)) * strength * poleScale;
      const dy = (sampleH(row + 1, column) - sampleH(row - 1, column)) * strength;
      const scale = 127.5 / Math.hypot(dx, dy, 1);
      const index = row * width + column;
      normals.data.set([127.5 + dx * scale, 127.5 + dy * scale, 127.5 + scale, 255], index * 4);
      ormData.data.set([
        clampByte(aoBuffer[index] * 255),
        clampByte(roughBuffer[index] * 255),
        clampByte(metalBuffer[index] * 255),
        255,
      ], index * 4);
    }
  }
  colorContext.putImageData(colors, 0, 0);
  normalContext.putImageData(normals, 0, 0);
  ormContext.putImageData(ormData, 0, 0);
  if (emissiveContext && emissiveData) emissiveContext.putImageData(emissiveData, 0, 0);
  return { surface, normal, orm, emissive };
}

window.landingOrbIds = LANDING_ORB_THEMES.map(({ id }) => id);
window.landingOrbPortraitDirectory = LANDING_ORB_PORTRAIT_DIRECTORY;
window.renderLandingOrb = async ({id, portraitsOnly}) => {
  const theme = LANDING_ORB_THEMES.find((entry) => entry.id === id);
  const art = theme && landingOrbArt(theme);
  if (!theme || !art || !landingOrbVisualBase(id)) throw Error("Expected a detailed landing theme.");
  const base = landingOrbVisualBase(id);
  const baked = portraitsOnly ? {} : maps(theme, art);
  const loader = new THREE.TextureLoader();
  const [map, normalMap, ormMap, emissiveMap] = baked.surface && baked.normal && baked.orm
    ? [
        new THREE.CanvasTexture(baked.surface),
        new THREE.CanvasTexture(baked.normal),
        new THREE.CanvasTexture(baked.orm),
        baked.emissive ? new THREE.CanvasTexture(baked.emissive) : undefined,
      ]
    : await Promise.all([
        loader.loadAsync(base + "-surface.webp"),
        loader.loadAsync(base + "-normal.webp"),
        loader.loadAsync(base + "-orm.webp"),
        art.hasEmissive ? loader.loadAsync(base + "-emissive.webp") : Promise.resolve(undefined),
      ]);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  normalMap.wrapS = THREE.RepeatWrapping;
  ormMap.wrapS = THREE.RepeatWrapping;
  if (emissiveMap) {
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.wrapS = THREE.RepeatWrapping;
  }

  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(0x000000, 0);
  renderer.setSize(ORB_PORTRAIT_FULL_SIZE, ORB_PORTRAIT_FULL_SIZE);

  const envHandle = createOrbEnvironmentTexture(renderer, art, theme);
  const cloudTexture = art.clouds ? createOrbCloudTexture(theme, art.clouds) : undefined;

  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, ORB_DAYLIGHT.ambient));
  scene.add(new THREE.HemisphereLight(ORB_DAYLIGHT.sky, art.fill, ORB_DAYLIGHT.hemisphere));
  const key = new THREE.DirectionalLight(ORB_DAYLIGHT.keyColor, ORB_DAYLIGHT.key);
  key.position.set(...ORB_DAYLIGHT.keyPosition);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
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
      map,
      normalMap,
      normalScale: new THREE.Vector2(0.78, 0.78),
      aoMap: ormMap,
      aoMapIntensity: 0.78,
      roughnessMap: ormMap,
      metalnessMap: ormMap,
      emissiveMap: emissiveMap ?? null,
      emissive: emissiveMap ? new THREE.Color("#ffffff") : new THREE.Color("#000000"),
      emissiveIntensity: emissiveMap ? 1.15 : 0,
      roughness: 1,
      metalness: 1,
      envMap: envHandle?.texture ?? null,
      envMapIntensity: 0.85,
    }),
  );
  sphere.receiveShadow = true;
  scene.add(sphere);

  if (art.clouds && cloudTexture) {
    const cloudMesh = new THREE.Mesh(
      new THREE.SphereGeometry(3, 72, 48),
      new THREE.MeshStandardMaterial({
        map: cloudTexture,
        transparent: true,
        opacity: art.clouds.opacity,
        depthWrite: false,
        roughness: 0.92,
        metalness: 0,
        emissive: art.clouds.style === "embers" ? new THREE.Color(art.clouds.color) : new THREE.Color("#000000"),
        emissiveIntensity: art.clouds.style === "embers" ? 0.85 : 0,
      }),
    );
    cloudMesh.scale.setScalar(art.clouds.scale);
    scene.add(cloudMesh);
  }

  const atmosphere = new THREE.Mesh(
    new THREE.SphereGeometry(3, 64, 48),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      uniforms: {
        glowColor: { value: new THREE.Color(theme.atmosphere) },
        sunColor: { value: new THREE.Color(ORB_DAYLIGHT.keyColor) },
        sunDirection: { value: ORB_SUN_DIRECTION.clone() },
        visibility: { value: 1 },
      },
      vertexShader: ORB_ATMOSPHERE_VERTEX_SHADER,
      fragmentShader: ORB_ATMOSPHERE_FRAGMENT_SHADER,
    }),
  );
  atmosphere.scale.setScalar(1.042);
  scene.add(atmosphere);

  if (theme.hasRings) {
    const ringGroup = new THREE.Group();
    ringGroup.rotation.set(1.16, -0.08, -0.3);
    for (const [inner, outer, innerHex, outerHex, baseOpacity] of PLANET_RINGS) {
      const ringMesh = new THREE.Mesh(
        new THREE.RingGeometry(inner, outer, 128),
        new THREE.ShaderMaterial({
          uniforms: {
            innerColor: { value: new THREE.Color(innerHex) },
            outerColor: { value: new THREE.Color(outerHex) },
            innerRadius: { value: inner },
            outerRadius: { value: outer },
            baseOpacity: { value: baseOpacity },
            visibility: { value: 1 },
            sunDirection: { value: ORB_SUN_DIRECTION.clone() },
            planetCenter: { value: new THREE.Vector3(0, 0, 0) },
            planetRadius: { value: 3.0 },
          },
          vertexShader: ORB_RING_VERTEX_SHADER,
          fragmentShader: ORB_RING_FRAGMENT_SHADER,
          side: THREE.DoubleSide,
          transparent: true,
          depthWrite: false,
        }),
      );
      ringGroup.add(ringMesh);
    }
    scene.add(ringGroup);
  }

  const batches = new Map();
  for (const landmark of art.landmarks) {
    const key = [landmark.shape, compactOrbLandmark(landmark), Boolean(landmark.showcase), Boolean(landmark.light), Boolean(landmark.castsShadow)].join(":");
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(landmark);
  }
  for (const landmarks of batches.values()) {
    const first = landmarks[0];
    const geometry = orbLandmarkGeometry(first.shape, compactOrbLandmark(first), first.showcase);
    const material = orbLandmarkMaterial(geometry, first);
    for (const mat of Array.isArray(material) ? material : [material]) {
      if (mat instanceof THREE.MeshStandardMaterial && envHandle) {
        mat.envMap = envHandle.texture;
        mat.envMapIntensity = 0.85;
      }
    }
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
  renderer.render(scene, camera);
  const portrait = renderer.domElement;
  const small = document.createElement("canvas");
  small.width = small.height = ORB_PORTRAIT_PREVIEW_SIZE;
  const downsample = small.getContext("2d");
  downsample.imageSmoothingQuality = "high";
  downsample.drawImage(portrait, 0, 0, ORB_PORTRAIT_PREVIEW_SIZE, ORB_PORTRAIT_PREVIEW_SIZE);
  const encoded = {
    ...(baked.surface && baked.normal && baked.orm ? {
      surface: baked.surface.toDataURL("image/webp", 0.90),
      normal: baked.normal.toDataURL("image/webp", 0.89),
      orm: baked.orm.toDataURL("image/webp", 0.90),
      ...(baked.emissive ? { emissive: baked.emissive.toDataURL("image/webp", 0.88) } : {}),
    } : {}),
    ["portrait-" + ORB_PORTRAIT_PREVIEW_SIZE]: small.toDataURL("image/webp", 0.90),
    ["portrait-" + ORB_PORTRAIT_FULL_SIZE]: portrait.toDataURL("image/webp", 0.90),
  };
  scene.traverse((obj) => {
    if (obj.isMesh) {
      obj.geometry.dispose();
      for (const material of Array.isArray(obj.material) ? obj.material : [obj.material]) material.dispose();
    }
  });
  map.dispose();
  normalMap.dispose();
  ormMap.dispose();
  emissiveMap?.dispose();
  cloudTexture?.dispose();
  envHandle?.dispose();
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
    /^\/landing-art\/v\d+\/[a-z-]+-(surface|normal|orm|emissive)\.webp$/.test(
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
