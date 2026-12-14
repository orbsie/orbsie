import * as THREE from "three";
import { clone as cloneSkeleton } from "three/addons/utils/SkeletonUtils.js";
import {
  catalogMaterialColor,
  disposeObjectResources,
  loadCatalogSourceScene,
  type AssetTextureTransfer,
  type PreparedAssetGeometry,
} from "./asset-geometry-core";
import { AssetGeometryError } from "./asset-geometry-error";
import type { PlaybackAsset } from "./asset-playback-catalog";
import {
  inspectCatalogGlbDocument,
  MAX_CATALOG_BOUND,
} from "./catalog-glb-validation.mjs";
import {
  catalogArticulationNodeIndex,
  CATALOG_NODE_MATRIX_TOLERANCE,
  MAX_ARTICULATION_BYTES,
  MAX_ARTICULATION_TRIANGLE_VERTICES,
} from "./catalog-runtime-profile.mjs";
import { catalogTextureBytes } from "./asset-texture";
import { prepareFormationParticles } from "./formation-particles";
import {
  catalogPartEditsSchema,
  catalogPartLocalMatrix,
  type CatalogPartEdit,
} from "./catalog-part-edits";

interface CatalogMeshProjection {
  nodeIndex?: number;
  offset: number;
  vertices: Uint32Array;
  materialGroups: readonly {
    start: number;
    count: number;
    materialIndex?: number;
  }[];
}

export interface CatalogClipBlend {
  readonly clipId?: string;
  readonly seconds: number;
  readonly weight: number;
}

export interface CatalogArticulationInstance {
  readonly root: THREE.Object3D;
  readonly vertexCount: number;
  readonly animated: boolean;
  readonly defaultClip?: string;
  readNodeMatrix(nodeIndex: number, target: THREE.Matrix4): boolean;
  applyPartEdits(
    geometry: THREE.BufferGeometry,
    texture?: AssetTextureTransfer,
  ): void;
  sample(
    geometry: THREE.BufferGeometry,
    clip: string | undefined,
    activeSeconds: number,
    blend?: CatalogClipBlend,
  ): void;
  dispose(): void;
}

export interface CatalogArticulationOptions {
  readonly partEdits?: readonly CatalogPartEdit[];
  readonly tint?: string;
}

export interface CatalogArticulationSource {
  readonly byteLength: number;
  createInstance(
    options?: CatalogArticulationOptions,
  ): CatalogArticulationInstance;
  dispose(): void;
}

function meshObjects(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) meshes.push(mesh);
  });
  return meshes;
}

function invalidGeometry(detail: string): never {
  throw new AssetGeometryError("parse-failed", detail);
}

function createProjection(meshes: readonly THREE.Mesh[], maxVertices: number) {
  let count = 0;
  const parts: CatalogMeshProjection[] = [];
  for (const mesh of meshes) {
    const { index, groups } = mesh.geometry;
    const position = mesh.geometry.getAttribute("position");
    if (!position) invalidGeometry("An articulated part has no vertices.");
    const vertexCount = index?.count ?? position.count;
    if (
      count + vertexCount >
      Math.min(maxVertices, MAX_ARTICULATION_TRIANGLE_VERTICES)
    )
      throw new AssetGeometryError(
        "too-large",
        "Articulated catalog vertex budget exceeded.",
      );
    const vertices = new Uint32Array(vertexCount);
    for (let vertex = 0; vertex < vertexCount; vertex++)
      vertices[vertex] = index?.getX(vertex) ?? vertex;
    let node: THREE.Object3D | null = mesh;
    while (node && !Number.isInteger(node.userData.orbsieCatalogNodeIndex))
      node = node.parent;
    parts.push({
      nodeIndex: node?.userData.orbsieCatalogNodeIndex,
      offset: count,
      vertices,
      materialGroups: groups.length
        ? groups
        : [{ start: 0, count: vertexCount }],
    });
    count += vertexCount;
  }
  if (!count) invalidGeometry("Articulated catalog geometry is empty.");
  return { parts, count };
}

// Each synchronous projection commits to its instance geometry before the
// next rig samples. Share scratch arrays across the scene and its cached models.
const projectedPositions = new Float32Array(
  MAX_ARTICULATION_TRIANGLE_VERTICES * 3,
);
const projectedNormals = new Float32Array(
  MAX_ARTICULATION_TRIANGLE_VERTICES * 3,
);

/**
 * Keep the skeleton and animation tracks on a private rig. The projected
 * vertices feed the existing formation and picking paths in both renderers.
 */
function createProjector(
  root: THREE.Object3D,
  parts: readonly CatalogMeshProjection[],
  count: number,
  edits?: ReadonlyMap<number, THREE.Matrix4>,
  nodes?: ReadonlyMap<number, THREE.Object3D>,
) {
  const meshes = meshObjects(root);
  const positions = projectedPositions.subarray(0, count * 3);
  const normals = projectedNormals.subarray(0, count * 3);
  const point = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const skinNormal = new THREE.Vector4();
  const normalMatrix = new THREE.Matrix3();
  const editedMatrix = new THREE.Matrix4();
  const primitiveLocal = new THREE.Matrix4();
  const box = new THREE.Box3();

  return (target: THREE.BufferGeometry) => {
    root.updateMatrixWorld(true);
    box.makeEmpty();
    for (const [meshIndex, mesh] of meshes.entries()) {
      const { vertices, offset, nodeIndex } = parts[meshIndex];
      const edit = nodeIndex === undefined ? undefined : edits?.get(nodeIndex);
      const partNode =
        nodeIndex === undefined ? undefined : nodes?.get(nodeIndex);
      let matrix = mesh.matrixWorld;
      if (edit && partNode) {
        editedMatrix.copy(partNode.matrixWorld).multiply(edit);
        if (mesh !== partNode) {
          // glTF can wrap a multi-primitive mesh in a group. Preserve each
          // primitive transform relative to the authored source-node pivot.
          primitiveLocal.identity();
          for (
            let child: THREE.Object3D | null = mesh;
            child && child !== partNode;
            child = child.parent
          )
            primitiveLocal.premultiply(child.matrix);
          editedMatrix.multiply(primitiveLocal);
        }
        matrix = editedMatrix;
      }
      const sourceNormal = mesh.geometry.getAttribute("normal");
      const skin = mesh as THREE.SkinnedMesh;
      normalMatrix.getNormalMatrix(matrix);
      for (const [localIndex, vertex] of vertices.entries()) {
        mesh.getVertexPosition(vertex, point).applyMatrix4(matrix);
        if (
          !(
            Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) <=
            MAX_CATALOG_BOUND
          )
        )
          invalidGeometry(
            "Articulated catalog pose exceeds its coordinate limits.",
          );
        box.expandByPoint(point);
        normal.fromBufferAttribute(sourceNormal, vertex);
        if (skin.isSkinnedMesh) {
          skinNormal.set(normal.x, normal.y, normal.z, 0);
          skin.applyBoneTransform(vertex, skinNormal);
          normal.set(skinNormal.x, skinNormal.y, skinNormal.z);
        }
        normal.applyNormalMatrix(normalMatrix);
        const destination = (offset + localIndex) * 3;
        point.toArray(positions, destination);
        normal.toArray(normals, destination);
      }
    }
    const position = target.getAttribute("position");
    const normalAttribute = target.getAttribute("normal");
    position.array.set(positions);
    normalAttribute.array.set(normals);
    position.needsUpdate = true;
    normalAttribute.needsUpdate = true;
    target.boundingBox ??= new THREE.Box3();
    target.boundingBox.copy(box);
    target.boundingSphere ??= new THREE.Sphere();
    box.getBoundingSphere(target.boundingSphere);
  };
}

function createGeometry(
  meshes: readonly THREE.Mesh[],
  parts: readonly CatalogMeshProjection[],
  count: number,
  textured: boolean,
) {
  const geometry = new THREE.BufferGeometry();
  const colors = new THREE.Float32BufferAttribute(count * 3, 3);
  const uv = textured
    ? new THREE.Float32BufferAttribute(count * 2, 2)
    : undefined;
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(count * 3, 3),
  );
  geometry.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(count * 3, 3),
  );
  geometry.setAttribute("color", colors);
  if (uv) geometry.setAttribute("uv", uv);
  for (const [meshIndex, mesh] of meshes.entries()) {
    const { vertices, offset, materialGroups } = parts[meshIndex];
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    const vertexColor = mesh.geometry.getAttribute("color");
    const sourceUv = mesh.geometry.getAttribute("uv");
    for (const { start, count: partCount, materialIndex } of materialGroups) {
      const tint = catalogMaterialColor(materials[materialIndex ?? 0]);
      for (
        let localIndex = start;
        localIndex < start + partCount;
        localIndex++
      ) {
        const vertex = vertices[localIndex];
        const destination = offset + localIndex;
        colors.setXYZ(
          destination,
          tint.r * (vertexColor?.getX(vertex) ?? 1),
          tint.g * (vertexColor?.getY(vertex) ?? 1),
          tint.b * (vertexColor?.getZ(vertex) ?? 1),
        );
        if (uv && sourceUv)
          uv.setXY(destination, sourceUv.getX(vertex), sourceUv.getY(vertex));
      }
    }
  }
  return geometry;
}

function poseInstance(
  root: THREE.Object3D,
  animations: readonly THREE.AnimationClip[],
  parts: readonly CatalogMeshProjection[],
  count: number,
  asset: PlaybackAsset,
  options: CatalogArticulationOptions = {},
): CatalogArticulationInstance {
  const nodes = new Map<number, THREE.Object3D>();
  root.traverse((object) => {
    const index = object.userData.orbsieCatalogNodeIndex;
    if (Number.isInteger(index)) nodes.set(index, object);
  });
  root.updateMatrixWorld(true);
  const transforms = new Map<number, THREE.Matrix4>();
  const tints = new Map<number, THREE.Color>();
  const overrides = options.partEdits?.length
    ? catalogPartEditsSchema.parse(options.partEdits)
    : [];
  const admitted = new Set(asset.runtimeProfile?.parts?.map(({ id }) => id));
  for (const edit of overrides) {
    if (!admitted.has(edit.partId))
      invalidGeometry("The catalog model has no admitted part for this edit.");
    const index = catalogArticulationNodeIndex(edit.partId)!;
    if (!nodes.has(index))
      invalidGeometry("The admitted catalog mesh part is unavailable.");
    const transform = catalogPartLocalMatrix(edit);
    if (transform) transforms.set(index, transform);
    if (edit.tint) tints.set(index, new THREE.Color(edit.tint));
  }
  const modelTint = options.tint ? new THREE.Color(options.tint) : undefined;
  const mixer = new THREE.AnimationMixer(root);
  const project = createProjector(root, parts, count, transforms, nodes);
  const clips = new Map(
    asset.runtimeProfile?.clips.map(({ id }, index) => [id, animations[index]]),
  );
  let disposed = false;
  let activeClip: string | undefined;
  let activeAction: THREE.AnimationAction | undefined;
  let outgoingClip: string | undefined;
  let outgoingAction: THREE.AnimationAction | undefined;
  let lastTarget: THREE.BufferGeometry | undefined;
  let lastTime = Number.NaN;
  let lastOutgoingTime = Number.NaN;
  let lastWeight = Number.NaN;
  let failed = false;
  return {
    root,
    vertexCount: count,
    animated: animations.length > 0,
    defaultClip: asset.runtimeProfile?.defaultClip,
    readNodeMatrix(nodeIndex, target) {
      const node = nodes.get(nodeIndex);
      if (disposed || failed || !node) return false;
      target.copy(node.matrixWorld);
      const edit = transforms.get(nodeIndex);
      if (edit) target.multiply(edit);
      return true;
    },
    applyPartEdits(geometry, texture) {
      if (disposed || !overrides.length) return;
      const colors = geometry.getAttribute("color");
      for (const part of parts) {
        const tint =
          (part.nodeIndex === undefined
            ? undefined
            : tints.get(part.nodeIndex)) ?? modelTint;
        if (!tint) continue;
        for (
          let index = part.offset;
          index < part.offset + part.vertices.length;
          index++
        )
          colors.setXYZ(index, tint.r, tint.g, tint.b);
      }
      colors.needsUpdate = true;
      if (transforms.size) project(geometry);
      // Resample the edited clone instead of reading the cached rest particles.
      geometry.deleteAttribute("formationPosition");
      geometry.deleteAttribute("formationColor");
      prepareFormationParticles(geometry, modelTint ? undefined : texture);
    },
    sample(target, requestedClip, activeSeconds, blend) {
      if (disposed) return;
      const clipId = requestedClip ?? asset.runtimeProfile?.defaultClip;
      const clip = clipId === undefined ? undefined : clips.get(clipId);
      const outgoingId = blend?.clipId !== clipId ? blend?.clipId : undefined;
      const outgoing =
        outgoingId === undefined ? undefined : clips.get(outgoingId);
      if (
        (clipId !== undefined && !clip) ||
        (outgoingId !== undefined && !outgoing)
      )
        invalidGeometry(
          `The selected animation clip is unavailable for ${asset.id}.`,
        );
      const seconds = Number.isFinite(activeSeconds)
        ? Math.max(0, activeSeconds)
        : 0;
      const time = clip ? seconds % clip.duration : 0;
      const outgoingTime =
        outgoing && Number.isFinite(blend?.seconds)
          ? Math.max(0, blend!.seconds) % outgoing.duration
          : 0;
      const weight =
        !blend || blend.clipId === clipId
          ? 1
          : THREE.MathUtils.clamp(blend.weight, 0, 1);
      if (clipId !== activeClip || outgoingId !== outgoingClip) {
        failed = false;
        mixer.stopAllAction();
        activeAction = clip ? mixer.clipAction(clip).reset().play() : undefined;
        outgoingAction = outgoing
          ? mixer.clipAction(outgoing).reset().play()
          : undefined;
        activeClip = clipId;
        outgoingClip = outgoingId;
      } else if (
        failed ||
        (lastTarget === target &&
          time === lastTime &&
          outgoingTime === lastOutgoingTime &&
          weight === lastWeight)
      )
        return;
      if (activeAction) {
        activeAction.time = time;
        activeAction.setEffectiveWeight(weight);
      }
      if (outgoingAction) {
        outgoingAction.time = outgoingTime;
        outgoingAction.setEffectiveWeight(1 - weight);
      }
      // Absolute channel times make the blend reproducible after pause, a
      // skipped renderer frame, late loading or a checkpoint reload.
      mixer.update(0);
      try {
        project(target);
      } catch (error) {
        failed = true;
        throw error;
      }
      lastTarget = target;
      lastTime = time;
      lastOutgoingTime = outgoingTime;
      lastWeight = weight;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      const skeletons = new Set<THREE.Skeleton>();
      for (const mesh of meshObjects(root)) {
        const skin = mesh as THREE.SkinnedMesh;
        if (skin.isSkinnedMesh) skeletons.add(skin.skeleton);
      }
      for (const skeleton of skeletons) skeleton.dispose();
      lastTarget = undefined;
    },
  };
}

/** Construct only after the loader has verified the exact descriptor bytes. */
export async function prepareCatalogArticulation(
  bytes: Uint8Array,
  asset: PlaybackAsset,
  maxVertices: number,
  maxGeometryBytes: number,
): Promise<
  PreparedAssetGeometry & { articulation: CatalogArticulationSource }
> {
  const profile = asset.runtimeProfile;
  if (!profile)
    invalidGeometry("The catalog model has no articulation profile.");
  const { nodes, ...expectedProfile } = profile;
  const nodeIndices = nodes?.map(({ id }) => catalogArticulationNodeIndex(id)!);
  let inspected: ReturnType<typeof inspectCatalogGlbDocument>;
  try {
    inspected = inspectCatalogGlbDocument(bytes, {
      runtimeProfile: profile.schemaVersion,
      defaultClip: profile.defaultClip ?? null,
      nodeIndices,
      editableNodeIndices: profile.parts?.map(({ id }) =>
        catalogArticulationNodeIndex(id)!,
      ),
    });
  } catch (error) {
    throw new AssetGeometryError(
      "parse-failed",
      "The articulated catalog resource is invalid.",
      { cause: error },
    );
  }
  if (
    JSON.stringify(inspected.runtimeProfile) !== JSON.stringify(expectedProfile)
  )
    throw new AssetGeometryError(
      "integrity-failed",
      "Catalog articulation metadata does not match the model.",
    );

  const { gltf, baseColorTexture, surface, doubleSided } =
    await loadCatalogSourceScene(
      bytes,
      asset,
      MAX_ARTICULATION_BYTES,
      maxGeometryBytes,
    );
  let geometry: THREE.BufferGeometry | undefined;
  try {
    if (
      gltf.animations.length !== profile.clips.length ||
      gltf.animations.some(
        (clip, index) => clip.duration !== profile.clips[index].durationSeconds,
      )
    ) {
      invalidGeometry(
        "The loaded catalog clips do not match their admitted durations.",
      );
    }
    if (
      nodes?.some(
        (node, index) => inspected.selectedNodes?.[index]?.name !== node.name,
      )
    )
      throw new AssetGeometryError(
        "integrity-failed",
        "Catalog attachment node names do not match the model.",
      );
    gltf.scene.updateMatrixWorld(true);
    const measuredNodes = new Map(
      nodes?.map((node) => [
        catalogArticulationNodeIndex(node.id)!,
        node.restMatrix,
      ]),
    );
    gltf.scene.traverse((object) => {
      const nodeIndex = gltf.parser.associations.get(object)?.nodes;
      delete object.userData.orbsieCatalogNodeIndex;
      if (nodeIndex === undefined) return;
      object.userData.orbsieCatalogNodeIndex = nodeIndex;
      const expectedMatrix = measuredNodes.get(nodeIndex);
      if (expectedMatrix) {
        if (
          object.matrixWorld.elements.some(
            (component, index) =>
              Math.abs(component - expectedMatrix[index]) >
              CATALOG_NODE_MATRIX_TOLERANCE,
          )
        )
          throw new AssetGeometryError(
            "integrity-failed",
            "Catalog attachment rest transform does not match the model.",
          );
        measuredNodes.delete(nodeIndex);
      }
    });
    if (measuredNodes.size)
      throw new AssetGeometryError(
        "integrity-failed",
        "A catalog attachment node is missing from the loaded rig.",
      );
    const meshes = meshObjects(gltf.scene);
    for (const mesh of meshes) {
      if (!mesh.geometry.getAttribute("normal"))
        mesh.geometry.computeVertexNormals();
    }
    const { parts, count } = createProjection(meshes, maxVertices);
    geometry = createGeometry(meshes, parts, count, Boolean(baseColorTexture));
    createProjector(gltf.scene, parts, count)(geometry);
    const box = geometry.boundingBox!;
    if (
      [box.min, box.max].some((point, side) =>
        point
          .toArray()
          .some(
            (value, axis) =>
              Math.abs(value - asset.bounds[side === 0 ? "min" : "max"][axis]) >
              0.0001,
          ),
      )
    ) {
      throw new AssetGeometryError(
        "integrity-failed",
        "Catalog rest bounds do not match the admitted collision proxy.",
      );
    }
    prepareFormationParticles(geometry, baseColorTexture);
    geometry.userData.orbsieCatalogArticulated = true;
    geometry.userData.orbsieAssetId = asset.id;
    geometry.userData.orbsieAssetPath = asset.path;
    geometry.userData.orbsieAssetDoubleSided =
      doubleSided ||
      meshes.every(({ material }) =>
        (Array.isArray(material) ? material : [material]).every(
          (entry) => entry.side === THREE.DoubleSide,
        ),
      );
    // The parsed geometry, channel arrays, projection mapping and decoded maps
    // are shared by leases and counted in the existing bounded loader cache.
    const byteLength =
      bytes.byteLength +
      count * Uint32Array.BYTES_PER_ELEMENT +
      Object.values(geometry.attributes).reduce(
        (sum, attr) => sum + attr.array.byteLength,
        0,
      ) +
      catalogTextureBytes(baseColorTexture, surface);
    if (byteLength > maxGeometryBytes)
      throw new AssetGeometryError(
        "too-large",
        "Articulated catalog geometry exceeds its decoded budget.",
      );
    let disposed = false;
    const articulation: CatalogArticulationSource = {
      byteLength,
      createInstance(options) {
        if (disposed)
          throw new AssetGeometryError(
            "disposed",
            "Catalog articulation is no longer available.",
          );
        return poseInstance(
          cloneSkeleton(gltf.scene),
          gltf.animations,
          parts,
          count,
          asset,
          options,
        );
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        disposeObjectResources(gltf.scene);
      },
    };
    return { geometry, baseColorTexture, surface, articulation };
  } catch (error) {
    geometry?.dispose();
    disposeObjectResources(gltf.scene);
    throw error;
  }
}
