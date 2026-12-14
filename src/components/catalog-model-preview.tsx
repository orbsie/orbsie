"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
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
import styles from "./catalog-browser.module.css";

const views = [
  { label: "Three-quarter", direction: [1, 0.68, 1], zoom: 1 },
  { label: "Front", direction: [0, 0.12, 1], zoom: 1 },
  { label: "Rear", direction: [0, 0.12, -1], zoom: 1 },
  { label: "Close-up", direction: [1, 0.6, 1], zoom: 1.65 },
] as const;

export function CatalogModelPreview({
  asset,
  label,
}: {
  asset: PlaybackAsset;
  label: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const setView = useRef<((index: number) => void) | null>(null);
  const [selectedView, setSelectedView] = useState<number | null>(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [attempt, setAttempt] = useState(0);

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
    const textures: THREE.Texture[] = [];
    const unavailable = () => {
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
      const geometry = loaded.geometry;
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

      let currentView = 0;
      setView.current = (index) => {
        currentView = index;
        const view = views[index];
        const [x, y, z] = view.direction;
        camera.position
          .set(x, y, z)
          .normalize()
          .multiplyScalar(3.6 / (Math.min(1, camera.aspect) * view.zoom));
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
      setStatus("ready");
    }

    void load().catch(unavailable);
    return () => {
      controller.abort();
      setView.current = null;
      element.removeEventListener("webglcontextlost", unavailable);
      observer?.disconnect();
      controls?.dispose();
      textures.forEach((texture) => texture.dispose());
      material?.dispose();
      release?.();
      loader.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
    };
  }, [asset, attempt]);

  return (
    <div>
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
