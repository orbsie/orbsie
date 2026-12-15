import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { sceneMotionSignature } from "../src/components/world";

function sceneWithPlatform() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 8, 12);
  const tree = new THREE.Group();
  tree.rotation.y = 0.4;
  scene.add(tree);
  // Hierarchical scenes pose every Formation group through its matrix.
  const platform = new THREE.Group();
  platform.matrixAutoUpdate = false;
  platform.position.set(2, 0.5, -1);
  platform.matrix.makeTranslation(2, 0.5, -1);
  platform.add(new THREE.Mesh(new THREE.BoxGeometry()));
  scene.add(platform);
  return { scene, camera, platform };
}

describe("scene motion signature", () => {
  it("is stable while nothing moves", () => {
    const { scene, camera } = sceneWithPlatform();
    expect(sceneMotionSignature(scene, camera)).toBe(
      sceneMotionSignature(scene, camera),
    );
  });

  it("sees a platform that moves only through its matrix", () => {
    const { scene, camera, platform } = sceneWithPlatform();
    const before = sceneMotionSignature(scene, camera);
    // A moving platform 0.47 m along its path; position stays the prop.
    platform.matrix.makeTranslation(2, 0.97, -1);
    expect(platform.position.y).toBe(0.5);
    expect(sceneMotionSignature(scene, camera)).not.toBe(before);
    platform.matrix.makeRotationY(0.2).setPosition(2, 0.5, -1);
    expect(sceneMotionSignature(scene, camera)).not.toBe(before);
  });

  it("sees morph target animation", () => {
    const { scene, camera } = sceneWithPlatform();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry());
    mesh.morphTargetInfluences = [0, 0];
    scene.add(mesh);
    const before = sceneMotionSignature(scene, camera);
    mesh.morphTargetInfluences[1] = 0.25;
    expect(sceneMotionSignature(scene, camera)).not.toBe(before);
  });

  it("sees the camera move", () => {
    const { scene, camera } = sceneWithPlatform();
    const before = sceneMotionSignature(scene, camera);
    camera.position.x += 0.01;
    expect(sceneMotionSignature(scene, camera)).not.toBe(before);
  });
});
