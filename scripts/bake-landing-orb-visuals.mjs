import { build } from "esbuild";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const portraitsOnly = args.includes("--portraits-only");
const [output, ...requested] = args.filter(
  (value) => value !== "--portraits-only",
);
if (args.includes("--help")) {
  console.log(
    "Usage: node scripts/bake-landing-orb-visuals.mjs [--portraits-only] [output-directory [theme-id...]]",
  );
  process.exit(0);
}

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
  createOrbRingShadow,
  ORB_ATMOSPHERE_FRAGMENT_SHADER,
  ORB_ATMOSPHERE_VERTEX_SHADER,
  ORB_RING_FRAGMENT_SHADER,
  ORB_RING_VERTEX_SHADER,
} from "./src/lib/landing-orb-environment";
import { ORB_PLANET_RADIUS, ORB_RING_BANDS, ORB_RING_ROTATION, landingOrbLighting, landingOrbPortraitExtent } from "./src/lib/landing-orb-presentation";
import { LANDING_ORB_PORTRAIT_DIRECTORY, LANDING_ORB_VISUAL_DIRECTORY, ORB_MAP_TIERS, ORB_INITIAL_ASSET_BYTES, ORB_PORTRAIT_PREVIEW_SIZE, ORB_PORTRAIT_FULL_SIZE } from "./src/lib/landing-orb-visuals";

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function setPixel(image, index, red, green, blue) {
  const offset = index * 4;
  image.data[offset] = red;
  image.data[offset + 1] = green;
  image.data[offset + 2] = blue;
  image.data[offset + 3] = 255;
}

function maps(theme, art, { width, height }) {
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
  const xByColumn = new Float64Array(width);
  const zByColumn = new Float64Array(width);
  for (let column = 0; column < width; column++) {
    const phi = 2 * Math.PI * (column + 0.5) / width;
    xByColumn[column] = -Math.cos(phi);
    zByColumn[column] = Math.sin(phi);
  }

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
      const sx = xByColumn[column] * ring;
      const sz = zByColumn[column] * ring;
      const sample = art.surface(sx, y, sz, theme);
      const { color, bump = 0.5 } = sample;
      const index = row * width + column;
      setPixel(colors, index, clampByte(color[0]), clampByte(color[1]), clampByte(color[2]));
      heights[index] = bump;
      aoBuffer[index] = sample.ao ?? 1.0;
      roughBuffer[index] = sample.roughness ?? art.roughness;
      metalBuffer[index] = sample.metalness ?? (art.metalness ?? 0.04);
      if (emissiveData) {
        const em = sample.emissive ?? [0, 0, 0];
        setPixel(emissiveData, index, clampByte(em[0]), clampByte(em[1]), clampByte(em[2]));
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
        const sx = xByColumn[col] * ring;
        const sz = zByColumn[col] * ring;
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
  const strength = (width / ORB_MAP_TIERS.compact.width) * 3.4;
  for (let row = 0; row < height; row++) {
    const theta = Math.PI * (row + 0.5) / height;
    const poleScale = 1 / Math.max(0.18, Math.sin(theta));
    for (let column = 0; column < width; column++) {
      const dx = (sampleH(row, column - 1) - sampleH(row, column + 1)) * strength * poleScale;
      const dy = (sampleH(row + 1, column) - sampleH(row - 1, column)) * strength;
      const scale = 127.5 / Math.hypot(dx, dy, 1);
      const index = row * width + column;
      setPixel(normals, index, 127.5 + dx * scale, 127.5 + dy * scale, 127.5 + scale);
      setPixel(ormData, index,
        clampByte(aoBuffer[index] * 255),
        clampByte(roughBuffer[index] * 255),
        clampByte(metalBuffer[index] * 255),
      );
    }
  }
  colorContext.putImageData(colors, 0, 0);
  normalContext.putImageData(normals, 0, 0);
  ormContext.putImageData(ormData, 0, 0);
  if (emissiveContext && emissiveData) emissiveContext.putImageData(emissiveData, 0, 0);
  return { surface, normal, orm, emissive };
}

function encode(canvas, quality) {
  const data = canvas.toDataURL("image/webp", quality);
  const prefix = "data:image/webp;base64,";
  if (!data.startsWith(prefix)) throw Error("WebP encoding unavailable.");
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return { data, size: ((data.length - prefix.length) * 3) / 4 - padding };
}

const webpQualities = [0.90, 0.87, 0.84, 0.81, 0.78, 0.75];

function encodeMaps(canvases, tier) {
  const { maxBytes } = ORB_MAP_TIERS[tier];
  const budget = tier === "compact" ? ORB_INITIAL_ASSET_BYTES : maxBytes;
  const files = Object.entries(canvases).filter(([, canvas]) => canvas);
  for (const quality of webpQualities) {
    const encoded = files.map(([kind, canvas]) => [kind, encode(canvas, quality)]);
    const bytes = encoded.reduce((sum, [, file]) => sum + file.size, 0);
    if (bytes <= maxBytes && encoded[0][1].size <= budget) {
      return Object.fromEntries(encoded.map(([kind, file]) => [kind, file.data]));
    }
  }
  throw Error("The " + tier + " map set exceeds its byte budget at quality 0.75.");
}

function encodePreview(canvas) {
  for (const quality of webpQualities) {
    const file = encode(canvas, quality);
    if (file.size <= ORB_INITIAL_ASSET_BYTES) return file.data;
  }
  throw Error("The preview portrait exceeds its byte budget at quality 0.75.");
}

window.landingOrbBakeSettings = {
  themes: LANDING_ORB_THEMES.map((theme) => ({
    id: theme.id,
    seed: theme.seed,
    hasEmissive: Boolean(landingOrbArt(theme)?.hasEmissive),
  })),
  directory: LANDING_ORB_PORTRAIT_DIRECTORY,
  mapDirectory: LANDING_ORB_VISUAL_DIRECTORY,
  mapTiers: ORB_MAP_TIERS,
  initialAssetBytes: ORB_INITIAL_ASSET_BYTES,
  portraitSizes: [ORB_PORTRAIT_PREVIEW_SIZE, ORB_PORTRAIT_FULL_SIZE],
};
window.renderLandingOrb = async ({id, portraitsOnly}) => {
  const theme = LANDING_ORB_THEMES.find((entry) => entry.id === id);
  const art = theme && landingOrbArt(theme);
  if (!theme || !art) throw Error("Expected a detailed landing theme.");
  const light = landingOrbLighting(id);
  const sunDirection = new THREE.Vector3(...light.keyPosition).normalize();
  const ringShadow = theme.hasRings ? createOrbRingShadow() : undefined;
  const base = "/maps/" + id;
  const high = portraitsOnly ? undefined : encodeMaps(maps(theme, art, ORB_MAP_TIERS.high), "high");
  const loader = new THREE.TextureLoader();
  const load = (kind) => loader.loadAsync(high?.[kind] ?? base + "-" + kind + ".webp");
  const [map, normalMap, ormMap, emissiveMap] = await Promise.all([
    load("surface"),
    load("normal"),
    load("orm"),
    art.hasEmissive ? load("emissive") : undefined,
  ]);
  map.colorSpace = THREE.SRGBColorSpace;
  normalMap.colorSpace = ormMap.colorSpace = THREE.NoColorSpace;
  if (emissiveMap) emissiveMap.colorSpace = THREE.SRGBColorSpace;

  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.setClearColor(0x000000, 0);
  renderer.setSize(ORB_PORTRAIT_FULL_SIZE, ORB_PORTRAIT_FULL_SIZE);
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  for (const texture of [map, normalMap, ormMap, emissiveMap]) {
    if (!texture) continue;
    texture.wrapS = THREE.RepeatWrapping;
    texture.anisotropy = anisotropy;
  }

  const envHandle = createOrbEnvironmentTexture(renderer, art, theme);
  const cloudTexture = art.clouds ? createOrbCloudTexture(theme, art.clouds) : undefined;

  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, light.ambient));
  scene.add(new THREE.HemisphereLight(light.sky, art.fill, light.hemisphere));
  const key = new THREE.DirectionalLight(light.keyColor, light.key);
  key.position.set(...light.keyPosition);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = light.shadowBias;
  key.shadow.normalBias = light.shadowNormalBias;
  key.shadow.radius = light.shadowRadius;
  const extent = light.shadowExtent;
  Object.assign(key.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent });
  key.shadow.camera.updateProjectionMatrix();
  scene.add(key);

  const sphere = new THREE.Mesh(
    landingOrbGeometry(theme, art, true),
    new THREE.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new THREE.Vector2(light.normalScale, light.normalScale),
      aoMap: ormMap,
      aoMapIntensity: 0.78,
      roughnessMap: ormMap,
      metalnessMap: ormMap,
      emissiveMap: emissiveMap ?? null,
      emissive: emissiveMap ? new THREE.Color("#ffffff") : new THREE.Color("#000000"),
      emissiveIntensity: emissiveMap ? 1.15 : 0,
      roughness: light.roughness,
      metalness: 1,
      envMap: envHandle?.texture ?? null,
      envMapIntensity: light.environment,
    }),
  );
  sphere.renderOrder = -3;
  sphere.receiveShadow = true;
  ringShadow?.apply(sphere.material);
  scene.add(sphere);

  if (art.clouds && cloudTexture) {
    const cloudMesh = new THREE.Mesh(
      new THREE.SphereGeometry(ORB_PLANET_RADIUS, 72, 48),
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
    cloudMesh.renderOrder = -2;
    cloudMesh.scale.setScalar(art.clouds.scale);
    scene.add(cloudMesh);
  }

  const atmosphere = new THREE.Mesh(
    new THREE.SphereGeometry(ORB_PLANET_RADIUS, 64, 48),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      uniforms: {
        glowColor: { value: new THREE.Color(theme.atmosphere) },
        sunColor: { value: new THREE.Color(light.keyColor) },
        sunDirection: { value: sunDirection },
        visibility: { value: light.atmosphere },
      },
      vertexShader: ORB_ATMOSPHERE_VERTEX_SHADER,
      fragmentShader: ORB_ATMOSPHERE_FRAGMENT_SHADER,
    }),
  );
  atmosphere.renderOrder = -4;
  atmosphere.scale.setScalar(1.042);
  scene.add(atmosphere);

  if (theme.hasRings) {
    const ringGroup = new THREE.Group();
    ringGroup.rotation.set(...ORB_RING_ROTATION);
    for (const [inner, outer, innerHex, outerHex, baseOpacity] of ORB_RING_BANDS) {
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
            sunDirection: { value: sunDirection },
            planetCenter: { value: new THREE.Vector3(0, 0, 0) },
            planetRadius: { value: ORB_PLANET_RADIUS },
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
    ringGroup.updateMatrixWorld(true);
    ringShadow?.update(ringGroup.matrixWorld, sunDirection, 1);
  }

  const batches = new Map();
  for (const landmark of art.landmarks) {
    const key = [landmark.shape, compactOrbLandmark(landmark), Boolean(landmark.showcase), Boolean(landmark.light), Boolean(landmark.drift), Boolean(landmark.castsShadow)].join(":");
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
        mat.envMapIntensity = light.environment;
      }
      if (first.light && first.drift) {
        mat.transparent = true;
        mat.opacity = 0.82;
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

  const portraitExtent = landingOrbPortraitExtent(Boolean(theme.hasRings));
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
  const portraits = {
    [ORB_PORTRAIT_PREVIEW_SIZE]: encodePreview(small),
    [ORB_PORTRAIT_FULL_SIZE]: encode(portrait, 0.90).data,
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
  return {
    portraits,
    portraitExtent,
    tiers: high ? {
      high,
      compact: encodeMaps(maps(theme, art, ORB_MAP_TIERS.compact), "compact"),
    } : undefined,
  };
};
`,
    resolveDir: process.cwd(),
    loader: "js",
  },
  bundle: true,
  write: false,
  format: "iife",
});

function mapKinds(hasEmissive) {
  return ["surface", "normal", "orm", ...(hasEmissive ? ["emissive"] : [])];
}

// Canvas encodes an sRGB ICC profile even for normal and ORM data. Strip the
// metadata so those maps upload as numeric channels without recompressing them.
// https://developers.google.com/speed/webp/docs/riff_container
function stripWebPProfile(bytes) {
  const header = bytes.subarray(0, 12);
  if (
    header.toString("ascii", 0, 4) !== "RIFF" ||
    header.toString("ascii", 8) !== "WEBP"
  ) {
    throw Error("Expected a WebP RIFF container.");
  }
  const chunks = [header];
  for (let offset = 12; offset < bytes.length;) {
    const type = bytes.toString("ascii", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const end = offset + 8 + size + (size % 2);
    if (end > bytes.length) throw Error("Truncated WebP chunk.");
    if (type === "VP8X") bytes[offset + 8] &= ~0x20;
    if (type !== "ICCP") chunks.push(bytes.subarray(offset, end));
    offset = end;
  }
  const result = Buffer.concat(chunks);
  result.writeUInt32LE(result.length - 8, 4);
  return result;
}

async function inspectImage(
  file,
  data,
  width,
  height,
  { colorSpace, portrait },
) {
  const bytes = stripWebPProfile(
    Buffer.from(data.slice(data.indexOf(",") + 1), "base64"),
  );
  const image = sharp(bytes);
  const info = await image.metadata();
  if (
    info.format !== "webp" ||
    info.width !== width ||
    info.height !== height ||
    info.channels !== (portrait ? 4 : 3) ||
    Boolean(info.hasAlpha) !== Boolean(portrait) ||
    info.hasProfile
  ) {
    throw Error(
      `${file} has unexpected image metadata: ${JSON.stringify({ format: info.format, width: info.width, height: info.height, channels: info.channels, hasAlpha: info.hasAlpha, hasProfile: info.hasProfile })}`,
    );
  }
  const metadata = {
    file,
    width,
    height,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    colorSpace,
  };
  if (portrait) {
    const alpha = await image.extractChannel("alpha").raw().toBuffer();
    const bounds = { left: width, top: height, right: -1, bottom: -1 };
    for (let pixel = 0; pixel < alpha.length; pixel++) {
      if (alpha[pixel] === 0) continue;
      const x = pixel % width;
      const y = Math.floor(pixel / width);
      bounds.left = Math.min(bounds.left, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.right = Math.max(bounds.right, x);
      bounds.bottom = Math.max(bounds.bottom, y);
    }
    if (
      bounds.left === 0 ||
      bounds.top === 0 ||
      bounds.right === width - 1 ||
      bounds.bottom === height - 1 ||
      bounds.right - bounds.left < width / 2 ||
      bounds.bottom - bounds.top < height / 2
    ) {
      throw Error(`${file} has a clipped or empty portrait.`);
    }
    metadata.alphaBounds = bounds;
  }
  return { metadata, bytes };
}

async function bakeTheme(page, theme, settings, previous) {
  const { id, seed, hasEmissive } = theme;
  const rendered = await page.evaluate(
    (options) => window.renderLandingOrb(options),
    { id, portraitsOnly },
  );
  const files = [];
  const tiers = previous?.tiers ?? {};
  if (!portraitsOnly) {
    for (const [tier, { width, height, maxBytes }] of Object.entries(
      settings.mapTiers,
    )) {
      const maps = {};
      let mapBytes = 0;
      for (const kind of mapKinds(hasEmissive)) {
        const base = tier === "compact" ? `${id}-compact` : id;
        const image = await inspectImage(
          `${base}-${kind}.webp`,
          rendered.tiers[tier][kind],
          width,
          height,
          {
            colorSpace:
              kind === "surface" || kind === "emissive" ? "srgb" : "linear",
          },
        );
        maps[kind] = image.metadata;
        mapBytes += image.metadata.bytes;
        files.push(image);
      }
      if (
        mapBytes > maxBytes ||
        (tier === "compact" && maps.surface.bytes > settings.initialAssetBytes)
      ) {
        throw Error(`${id} ${tier} maps exceed their byte budget.`);
      }
      tiers[tier] = { mapBytes, maps };
    }
  }

  const portraits = {};
  for (const size of settings.portraitSizes) {
    const image = await inspectImage(
      `${id}-portrait-${size}.webp`,
      rendered.portraits[size],
      size,
      size,
      { colorSpace: "srgb", portrait: true },
    );
    if (
      size === settings.portraitSizes[0] &&
      image.metadata.bytes > settings.initialAssetBytes
    ) {
      throw Error(`${id} preview portrait exceeds its byte budget.`);
    }
    portraits[size] = image.metadata;
    files.push(image);
  }
  return {
    files,
    manifestEntry: {
      seed,
      hasEmissive,
      tiers,
      portraitHalfExtent: rendered.portraitExtent,
      portraits,
    },
  };
}

let mapFolder;
const server = createServer(async (request, response) => {
  const map = /^\/maps\/([a-z-]+-(?:surface|normal|orm|emissive)\.webp)$/.exec(
    request.url ?? "",
  );
  if (map) {
    try {
      const bytes = await readFile(resolve(mapFolder, map[1]));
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
let browser;
try {
  browser = await chromium.launch({
    args:
      process.env.ORBSIE_LANDING_GPU === "native"
        ? [
            "--use-gl=angle",
            "--use-angle=vulkan",
            "--enable-features=Vulkan",
            "--ignore-gpu-blocklist",
          ]
        : [
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
          ],
  });
  const page = await browser.newPage();
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const settings = await page.evaluate(() => window.landingOrbBakeSettings);
  const selections = new Set(requested);
  const themes = settings.themes.filter(
    ({ id }) => !selections.size || selections.has(id),
  );
  if (selections.size && themes.length !== selections.size) {
    const unknown = [...selections].filter(
      (id) => !themes.some((theme) => theme.id === id),
    );
    throw Error(`Unknown landing theme: ${unknown.join(", ")}`);
  }
  const folder = resolve(output ?? `public${settings.directory}`);
  await mkdir(folder, { recursive: true });
  const manifestFile = resolve(folder, "manifest.json");
  let manifest = { schemaVersion: 1, themes: {} };
  try {
    manifest = JSON.parse(await readFile(manifestFile, "utf8"));
    if (manifest.schemaVersion !== 1 || !manifest.themes) {
      throw Error(`${manifestFile} has an unsupported schema.`);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  for (const theme of themes) {
    const previous = manifest.themes[theme.id];
    mapFolder = previous?.tiers?.high
      ? folder
      : resolve(`public${settings.mapDirectory}`);
    console.log(`Baking ${theme.id}`);
    const { files, manifestEntry } = await bakeTheme(
      page,
      theme,
      settings,
      previous,
    );
    if (browserErrors.length) {
      throw Error(
        `Browser errors while baking ${theme.id}:\n${browserErrors.join("\n")}`,
      );
    }
    for (const { metadata, bytes } of files) {
      await writeFile(resolve(folder, metadata.file), bytes);
      console.log(metadata.file, metadata.bytes);
    }
    if (!portraitsOnly && !theme.hasEmissive) {
      await rm(resolve(folder, `${theme.id}-emissive.webp`), { force: true });
      await rm(resolve(folder, `${theme.id}-compact-emissive.webp`), {
        force: true,
      });
    }
    manifest.themes[theme.id] = manifestEntry;
    await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  }
} finally {
  await browser?.close();
  server.close();
}
