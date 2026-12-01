import {
  AmbientLight,
  Box3,
  Color,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  SRGBColorSpace,
  Vector3,
  WebGLRenderTarget,
  type Scene,
  type WebGLRenderer,
} from "three";
import type { Project } from "./protocol";
import { applyCatalogReflections } from "./catalog-reflections";
import { captureSceneCanvas } from "./scene-review-capture";
import { withStaticModelScene } from "./static-model-export";

const VIEWS = [
  { label: "Front (+Z)", eye: [0, 0, 1], up: [0, 1, 0] },
  { label: "Right (+X)", eye: [1, 0, 0], up: [0, 1, 0] },
  { label: "Top (+Y)", eye: [0, 1, 0], up: [0, 0, -1] },
  { label: "Three-quarter", eye: [1, 0.76, 1], up: [0, 1, 0] },
] as const;
const PANEL_SIZE = 192;
const LABEL_SIZE = 22;

function renderViews(
  renderer: WebGLRenderer,
  scene: Scene,
  signal?: AbortSignal,
) {
  const bounds = new Box3().setFromObject(scene);
  const center = bounds.getCenter(new Vector3());
  const radius = bounds.getSize(new Vector3()).length() / 2;
  if (bounds.isEmpty() || !Number.isFinite(radius) || radius <= 0)
    throw Error("No measurable objects for the review views.");
  // Keep tiny features precise on objects placed far from the world origin.
  scene.position.sub(center);
  center.set(0, 0, 0);

  const sheet = document.createElement("canvas");
  sheet.width = 2 * PANEL_SIZE;
  sheet.height = 2 * (PANEL_SIZE + LABEL_SIZE);
  const context = sheet.getContext("2d");
  if (!context) throw Error("The review view canvas is unavailable.");

  scene.background = new Color("#e6eeed");
  scene.add(new AmbientLight("#ffffff", 2.15));
  const key = new DirectionalLight("#fff0db", 2.65);
  key.target.position.copy(center);
  key.position.copy(center).add(new Vector3(1, 2, 1.25).multiplyScalar(radius));
  scene.add(key, key.target);
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    for (const material of Array.isArray(object.material)
      ? object.material
      : [object.material]) {
      if (material instanceof MeshStandardMaterial)
        applyCatalogReflections(material);
    }
  });

  const camera = new OrthographicCamera(
    -radius * 1.08,
    radius * 1.08,
    radius * 1.08,
    -radius * 1.08,
    radius * 0.02,
    radius * 6,
  );
  const target = new WebGLRenderTarget(PANEL_SIZE, PANEL_SIZE);
  target.texture.colorSpace = SRGBColorSpace;
  const pixels = new Uint8Array(PANEL_SIZE * PANEL_SIZE * 4);
  const tile = context.createImageData(PANEL_SIZE, PANEL_SIZE);
  const rowBytes = PANEL_SIZE * 4;
  const lastTarget = renderer.getRenderTarget();
  const cubeFace = renderer.getActiveCubeFace();
  const mipLevel = renderer.getActiveMipmapLevel();
  try {
    renderer.setRenderTarget(target);
    for (const [index, view] of VIEWS.entries()) {
      signal?.throwIfAborted();
      const x = (index % 2) * PANEL_SIZE;
      const y = Math.floor(index / 2) * (PANEL_SIZE + LABEL_SIZE);
      camera.up.set(view.up[0], view.up[1], view.up[2]);
      camera.position
        .set(view.eye[0], view.eye[1], view.eye[2])
        .normalize()
        .multiplyScalar(radius * 2.5)
        .add(center);
      camera.lookAt(center);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(
        target,
        0,
        0,
        PANEL_SIZE,
        PANEL_SIZE,
        pixels,
      );
      for (let row = 0; row < PANEL_SIZE; row++) {
        const input = (PANEL_SIZE - row - 1) * rowBytes;
        tile.data.set(pixels.subarray(input, input + rowBytes), row * rowBytes);
      }
      context.fillStyle = "#20333b";
      context.fillRect(x, y, PANEL_SIZE, LABEL_SIZE);
      context.fillStyle = "#f4f8f7";
      context.font = "12px sans-serif";
      context.fillText(view.label, x + 8, y + 15);
      context.putImageData(tile, x, y + LABEL_SIZE);
    }
  } finally {
    renderer.setRenderTarget(lastTarget, cubeFace, mipLevel);
    target.dispose();
  }
  return captureSceneCanvas(sheet);
}

export async function captureModelReviewViews(
  renderer: WebGLRenderer,
  project: Project,
  selected: string | undefined,
  signal?: AbortSignal,
) {
  return withStaticModelScene(
    project,
    selected,
    (scene) => renderViews(renderer, scene, signal),
    signal,
  );
}
