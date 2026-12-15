"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import type { CatalogArticulationInstance } from "@/lib/catalog-articulation";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  addEditorPlaybackAssets,
  type PlaybackAsset,
} from "@/lib/asset-playback-catalog";
import { createAssetGeometryLoader } from "@/lib/asset-geometry";
import {
  applyCatalogSurface,
  catalogAssetMaterialSide,
  createAssetDataTexture,
  createCatalogSurface,
} from "@/lib/asset-texture";
import { applyCatalogReflections } from "@/lib/catalog-reflections";
import type { CatalogVisualReference } from "@/lib/catalog-visual-reference";
import type { CatalogPartPatch } from "@/lib/catalog-draft";
import { cloneOwnedGeometry } from "@/lib/owned-geometry";
import styles from "./catalog-browser.module.css";

const views = [
  { label: "Three-quarter", direction: [1, 0.68, 1], zoom: 1 },
  { label: "Front", direction: [0, 0.12, 1], zoom: 1 },
  { label: "Rear", direction: [0, 0.12, -1], zoom: 1 },
  { label: "Close-up", direction: [1, 0.6, 1], zoom: 1.65 },
] as const;

export type CatalogPreviewCapture = Pick<
  CatalogVisualReference,
  "assetId" | "sha256" | "images"
>;

const referenceViews = [
  { angle: "front", view: views[1] },
  { angle: "three-quarter", view: views[0] },
] as const;
const referenceSize = 256;
const maxImageLength = 64 * 1024;

function aimPreview(
  camera: THREE.PerspectiveCamera,
  view: (typeof views)[number],
) {
  const [x, y, z] = view.direction;
  camera.position
    .set(x, y, z)
    .normalize()
    .multiplyScalar(3.6 / (Math.min(1, camera.aspect) * view.zoom));
}

function previewImages(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  if (renderer.getContext().isContextLost()) return [];
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = referenceSize;
  const context = canvas.getContext("2d");
  if (!context) return [];
  const smaller = document.createElement("canvas");
  const smallerContext = smaller.getContext("2d");
  const camera = new THREE.PerspectiveCamera(35, 1, 0.02, 40);
  const target = new THREE.WebGLRenderTarget(referenceSize, referenceSize);
  target.texture.colorSpace = THREE.SRGBColorSpace;
  const image = context.createImageData(referenceSize, referenceSize);
  const pixels = new Uint8Array(image.data.length);
  const rowBytes = referenceSize * 4;
  const background = scene.background;
  const previous = renderer.getRenderTarget();
  const cubeFace = renderer.getActiveCubeFace();
  const mipLevel = renderer.getActiveMipmapLevel();
  const captures: CatalogVisualReference["images"] = [];
  try {
    scene.background = new THREE.Color("#eef2e9");
    renderer.setRenderTarget(target);
    for (const { angle, view } of referenceViews) {
      aimPreview(camera, view);
      camera.lookAt(0, 0, 0);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(
        target,
        0,
        0,
        referenceSize,
        referenceSize,
        pixels,
      );
      const containsModel = pixels.some(
        (value, offset) => offset % 4 !== 3 && value !== pixels[offset % 4],
      );
      if (!containsModel) continue;
      for (let row = 0; row < referenceSize; row++) {
        const start = (referenceSize - row - 1) * rowBytes;
        image.data.set(
          pixels.subarray(start, start + rowBytes),
          row * rowBytes,
        );
      }
      context.putImageData(image, 0, 0);
      let encoded = canvas.toDataURL("image/png");
      for (const size of [192, 128]) {
        if (encoded.length <= maxImageLength || !smallerContext) break;
        smaller.width = smaller.height = size;
        smallerContext.drawImage(canvas, 0, 0, size, size);
        encoded = smaller.toDataURL("image/png");
      }
      if (
        encoded.startsWith("data:image/png;base64,") &&
        encoded.length <= maxImageLength
      )
        captures.push({ angle, image: encoded });
    }
  } finally {
    scene.background = background;
    renderer.setRenderTarget(previous, cubeFace, mipLevel);
    target.dispose();
  }
  return captures;
}

export function CatalogModelPreview({
  asset,
  label,
  captureRef,
  partEdit,
}: {
  asset: PlaybackAsset;
  label: string;
  captureRef?: RefObject<(() => CatalogPreviewCapture) | null>;
  partEdit?: CatalogPartPatch;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const setView = useRef<((index: number) => void) | null>(null);
  const [selectedView, setSelectedView] = useState<number | null>(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [partPreviewFailed, setPartPreviewFailed] = useState(false);
  const [clip, setClip] = useState(
    asset.runtimeProfile?.defaultClip ?? asset.runtimeProfile?.clips[0]?.id,
  );
  const playback = useRef({ paused, clip, partEdit });
  playback.current = { paused, clip, partEdit };

  useEffect(() => {
    if (!canvas.current || !viewport.current) return;
    const element = canvas.current;
    const container = viewport.current;
    const controller = new AbortController();
    const loader = createAssetGeometryLoader({ maxCacheEntries: 1 });
    let renderer: THREE.WebGLRenderer | undefined;
    let controls: OrbitControls | undefined;
    let observer: ResizeObserver | undefined;
    let material: THREE.MeshStandardMaterial | undefined;
    let release: (() => void) | undefined;
    let articulation: CatalogArticulationInstance | undefined;
    let ownedGeometry: THREE.BufferGeometry | undefined;
    let partRig: CatalogArticulationInstance | undefined;
    let partGeometry: THREE.BufferGeometry | undefined;
    let animationFrame: number | undefined;
    const textures: THREE.Texture[] = [];
    const unavailable = () => {
      if (captureRef) captureRef.current = null;
      if (!controller.signal.aborted) setStatus("error");
    };
    element.addEventListener("webglcontextlost", unavailable);

    async function load() {
      addEditorPlaybackAssets(
        { schemaVersion: "orbsie.asset-catalog/v1", assets: [asset] },
        [asset.id],
      );
      const loaded = await loader.load(asset.id, { signal: controller.signal });
      if (controller.signal.aborted) {
        loaded.release();
        return;
      }
      release = loaded.release;
      const source = loaded.articulation;
      articulation = source?.createInstance();
      const geometry = articulation
        ? (ownedGeometry = cloneOwnedGeometry(loaded.geometry))
        : loaded.geometry;
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      if (!bounds || bounds.isEmpty()) throw Error("Empty catalog model.");
      const center = bounds.getCenter(new THREE.Vector3());
      const diameter = bounds.getSize(new THREE.Vector3()).length();
      if (!Number.isFinite(diameter) || diameter <= 0)
        throw Error("Invalid model bounds.");

      const gl = new THREE.WebGLRenderer({
        canvas: element,
        alpha: true,
        antialias: true,
      });
      renderer = gl;
      gl.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      gl.outputColorSpace = THREE.SRGBColorSpace;

      material = new THREE.MeshStandardMaterial({
        vertexColors: Boolean(geometry.getAttribute("color")),
        side: catalogAssetMaterialSide(geometry),
      });
      if (loaded.baseColorTexture) {
        material.map = createAssetDataTexture(loaded.baseColorTexture);
        textures.push(material.map);
      }
      const surface = loaded.surface && createCatalogSurface(loaded.surface);
      if (surface?.normal) textures.push(surface.normal);
      if (surface?.packed) textures.push(surface.packed);
      applyCatalogSurface(material, surface);
      applyCatalogReflections(material);

      const scene = new THREE.Scene();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.setScalar(2 / diameter);
      mesh.position.copy(center).multiplyScalar(-2 / diameter);
      scene.add(mesh, new THREE.HemisphereLight(0xf2faff, 0x958972, 2.25));
      const key = new THREE.DirectionalLight(0xfff3e0, 2.5);
      key.position.set(3, 5, 4);
      scene.add(key);
      const fill = new THREE.DirectionalLight(0xe1edff, 1.15);
      fill.position.set(-3, 2, -4);
      scene.add(fill);

      const camera = new THREE.PerspectiveCamera(35, 1, 0.02, 40);
      const orbit = new OrbitControls(camera, element);
      controls = orbit;
      orbit.enablePan = false;
      orbit.enableZoom = false;
      orbit.addEventListener("start", () => setSelectedView(null));
      const draw = () => gl.render(scene, camera);
      orbit.addEventListener("change", draw);

      function showPartEdit(patch: CatalogPartPatch | undefined) {
        // Swap only the private geometry and rig. Source textures, camera and
        // playback time stay shared with the pristine catalog preview.
        partRig?.dispose();
        partGeometry?.dispose();
        partRig = partGeometry = undefined;
        mesh.geometry = geometry;
        if (!patch || !source) {
          setPartPreviewFailed(Boolean(patch));
          return;
        }
        try {
          partRig = source.createInstance({ partEdits: [patch] });
          partGeometry = cloneOwnedGeometry(loaded.geometry);
          partRig.applyPartEdits(partGeometry, loaded.baseColorTexture);
          mesh.geometry = partGeometry;
          setPartPreviewFailed(false);
        } catch {
          partRig?.dispose();
          partGeometry?.dispose();
          partRig = partGeometry = undefined;
          setPartPreviewFailed(true);
        }
      }

      let currentView = 0;
      setView.current = (index) => {
        currentView = index;
        aimPreview(camera, views[index]);
        orbit.update();
        draw();
      };
      const resize = () => {
        const { clientWidth: width, clientHeight: height } = container;
        if (width <= 0 || height <= 0) return;
        gl.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        setView.current?.(currentView);
      };
      observer = new ResizeObserver(resize);
      observer.observe(container);
      resize();
      if (captureRef)
        captureRef.current = () => ({
          assetId: asset.id,
          sha256: asset.sha256,
          images:
            partRig || playback.current.partEdit
              ? []
              : previewImages(gl, scene),
        });
      setStatus("ready");
      if (articulation) {
        let lastTime = performance.now();
        let activeSeconds = 0;
        let sampledAt = -1;
        let previousClip = playback.current.clip;
        let queuedEdit: CatalogPartPatch | undefined;
        let displayedEdit: CatalogPartPatch | undefined;
        let applyEditAt = 0;
        const tick = (now: number) => {
          if (controller.signal.aborted) return;
          const delta = Math.min(0.04, Math.max(0, (now - lastTime) / 1000));
          lastTime = now;
          const current = playback.current;
          if (current.partEdit !== queuedEdit) {
            queuedEdit = current.partEdit;
            applyEditAt = queuedEdit ? now + 75 : now;
          }
          if (queuedEdit !== displayedEdit && now >= applyEditAt) {
            displayedEdit = queuedEdit;
            showPartEdit(displayedEdit);
            sampledAt = -1;
          }
          if (current.clip !== previousClip) {
            activeSeconds = 0;
            sampledAt = -1;
            previousClip = current.clip;
          }
          if (!current.paused && !document.hidden) activeSeconds += delta;
          const sample = Math.floor(activeSeconds * 30) / 30;
          if (sample !== sampledAt) {
            try {
              (partRig ?? articulation)!.sample(
                mesh.geometry,
                current.clip,
                sample,
              );
              sampledAt = sample;
              draw();
            } catch {
              if (!partRig) {
                unavailable();
                return;
              }
              showPartEdit(undefined);
              setPartPreviewFailed(true);
              draw();
            }
          }
          animationFrame = requestAnimationFrame(tick);
        };
        animationFrame = requestAnimationFrame(tick);
      }
    }

    void load().catch(unavailable);
    return () => {
      controller.abort();
      if (captureRef) captureRef.current = null;
      setView.current = null;
      element.removeEventListener("webglcontextlost", unavailable);
      if (animationFrame !== undefined) cancelAnimationFrame(animationFrame);
      articulation?.dispose();
      partRig?.dispose();
      ownedGeometry?.dispose();
      partGeometry?.dispose();
      observer?.disconnect();
      controls?.dispose();
      textures.forEach((texture) => texture.dispose());
      material?.dispose();
      release?.();
      loader.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
    };
  }, [asset, attempt, captureRef]);

  return (
    <div>
      {Boolean(asset.runtimeProfile?.clips.length) && (
        <div className={styles.angles}>
          <label>
            Animation{" "}
            <select
              aria-label="Preview animation"
              value={clip ?? ""}
              onChange={(event) => setClip(event.target.value)}
            >
              {asset.runtimeProfile?.clips.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => setPaused((value) => !value)}>
            {paused ? "Play animation" : "Pause animation"}
          </button>
        </div>
      )}
      <div ref={viewport} className={styles.stage}>
        <canvas
          ref={canvas}
          role="img"
          aria-label={`Rendered 3D model of ${label}`}
          hidden={status !== "ready"}
        />
        {status === "loading" && <p role="status">Loading 3D preview…</p>}
        {status === "error" && (
          <div className={styles.previewError}>
            <p role="status">3D preview unavailable.</p>
            <button
              type="button"
              onClick={() => {
                setStatus("loading");
                setSelectedView(0);
                setAttempt((value) => value + 1);
              }}
            >
              Retry preview
            </button>
          </div>
        )}
      </div>
      {partEdit && partPreviewFailed && (
        <p role="status">This part change could not be shown in the preview.</p>
      )}
      <div className={styles.angles} aria-label="Preview angle" role="group">
        {views.map(({ label }, index) => (
          <button
            key={label}
            type="button"
            aria-pressed={selectedView === index}
            disabled={status !== "ready"}
            onClick={() => {
              setSelectedView(index);
              setView.current?.(index);
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
