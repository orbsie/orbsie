"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import {
  MIN_CATALOG_INSTANCES,
  supportsCatalogInstanceMatrix,
} from "@/lib/catalog-static-instances";

export interface CatalogInstanceSource {
  readonly group: THREE.Group;
  readonly mesh: THREE.Mesh;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
  readonly holdAppearance: () => () => void;
  readonly recordDraw: () => void;
}

export type CatalogInstanceRegistry = Map<
  string,
  () => CatalogInstanceSource | undefined
>;

const emptyGeometry = new THREE.BufferGeometry();

export function CatalogStaticBatch({
  ids,
  registry,
}: {
  ids: readonly string[];
  registry: CatalogInstanceRegistry;
}) {
  const camera = useThree((state) => state.camera);
  const batch = useMemo(() => {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true });
    const mesh = new THREE.InstancedMesh(emptyGeometry, material, ids.length);
    mesh.count = 0;
    mesh.visible = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Each Formation keeps its interactive mesh and exact geometry for picking.
    mesh.raycast = () => undefined;
    const drawn: CatalogInstanceSource[] = [];
    mesh.onAfterRender = (_renderer, _scene, renderCamera) => {
      if (renderCamera === camera)
        for (const source of drawn) source.recordDraw();
    };
    return {
      material,
      mesh,
      drawn,
      matrix: new THREE.Matrix4(),
      release: undefined as (() => void) | undefined,
    };
  }, [camera, ids.length]);
  useLayoutEffect(() => {
    return () => {
      for (const source of batch.drawn) source.material.visible = true;
      batch.drawn.length = 0;
      batch.mesh.dispose();
      batch.material.map?.dispose();
      batch.material.map = null;
      batch.mesh.geometry = emptyGeometry;
      batch.release?.();
      batch.release = undefined;
      batch.material.dispose();
    };
  }, [batch]);

  useFrame(() => {
    for (const source of batch.drawn) source.material.visible = true;
    batch.drawn.length = 0;
    for (const id of ids) {
      const source = registry.get(id)?.();
      if (!source) continue;
      if (source.group.matrixAutoUpdate) source.group.updateMatrix();
      if (source.mesh.matrixAutoUpdate) source.mesh.updateMatrix();
      batch.matrix.multiplyMatrices(source.group.matrix, source.mesh.matrix);
      if (!supportsCatalogInstanceMatrix(batch.matrix)) continue;
      batch.mesh.setMatrixAt(batch.drawn.length, batch.matrix);
      batch.drawn.push(source);
    }
    const active = batch.drawn.length >= MIN_CATALOG_INSTANCES;
    batch.mesh.visible = active;
    batch.mesh.count = active ? batch.drawn.length : 0;
    if (!active) {
      batch.drawn.length = 0;
      return;
    }
    const first = batch.drawn[0];
    const original = first.material;
    if (batch.mesh.geometry !== first.geometry) {
      const release = first.holdAppearance();
      const map = original.map?.clone() ?? null;
      if (map) map.needsUpdate = true;
      batch.material.map?.dispose();
      batch.material.needsUpdate = true;
      batch.material.map = map;
      batch.mesh.geometry = first.geometry;
      batch.release?.();
      batch.release = release;
    }
    if (
      batch.material.side !== original.side ||
      Boolean(batch.material.map) !== Boolean(original.map)
    )
      batch.material.needsUpdate = true;
    batch.material.side = original.side;
    batch.material.roughness = original.roughness;
    batch.material.metalness = original.metalness;
    batch.material.envMapIntensity = original.envMapIntensity;
    batch.mesh.instanceMatrix.needsUpdate = true;
    // A hidden material skips normal and shadow passes. The mesh remains
    // visible to the same pointer handlers, with its unchanged source geometry.
    for (const source of batch.drawn) source.material.visible = false;
  });

  return <primitive object={batch.mesh} />;
}
