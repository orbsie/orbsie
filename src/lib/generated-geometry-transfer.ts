import * as THREE from "three";

export type WorkerGeometry = {
  attributes: Record<
    string,
    { array: Float32Array; itemSize: number; normalized: boolean }
  >;
  box: { min: THREE.Vector3; max: THREE.Vector3 };
  sphere: { center: THREE.Vector3; radius: number };
  userData: Record<string, unknown>;
};

export function restoreWorkerGeometry(
  data: WorkerGeometry,
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  try {
    for (const [name, attribute] of Object.entries(data.attributes))
      geometry.setAttribute(
        name,
        new THREE.BufferAttribute(
          attribute.array,
          attribute.itemSize,
          attribute.normalized,
        ),
      );
    geometry.boundingBox = new THREE.Box3(
      new THREE.Vector3().copy(data.box.min),
      new THREE.Vector3().copy(data.box.max),
    );
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3().copy(data.sphere.center),
      data.sphere.radius,
    );
    geometry.userData = data.userData;
    return geometry;
  } catch (error) {
    geometry.dispose();
    throw error;
  }
}
