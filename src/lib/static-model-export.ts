import { CATALOG_EMISSION_ATTRIBUTE } from "./catalog-material-profile.mjs";
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { createTransformAnimationClips } from "./animated-model-export";
import { AssetGeometryLoader } from "./asset-geometry";
import { readCatalogProvenance } from "./catalog-provenance-client";
import { referencedCatalogIds } from "./catalog-provenance";
import {
  applyCatalogSurface,
  catalogAssetMaterialSide,
  createAssetDataTexture,
  createCatalogSurface,
  type CatalogSurfaceTextures,
} from "./asset-texture";
import {
  findSurfaceMaterial,
  type NamedSurfaceAssignment,
} from "./surface-materials";
import {
  loadSurfaceMaterial,
  surfaceMapsForAssignment,
  surfaceSamplerKey,
  type LoadedSurfaceMaps,
} from "./surface-material-loader";
import { tintSurfaceMaps, wholeSurfaceTint } from "./surface-material-tint";
import {
  prepareAssignedSurfaceMaterialGeometry,
  prepareAssignedSurfaceMaterialSpans,
  resolveSurfaceMaterialSpans,
} from "./surface-material-uv";
import { entityGeometry } from "./geometry";
import { cloneOwnedGeometry } from "./owned-geometry";
import { MATERIAL_ROLE_BLEND, paletteColorForEntity } from "./art-direction";
import { gameProgramSchema } from "./game-program";
import { GeneratedGeometryLoader } from "./generated-geometry";
import {
  GENERATED_SURFACE_ATTRIBUTE,
  generatedMaterialSpans,
} from "./generated-materials";
import {
  resolveSceneTransforms,
  type ResolvedScene,
  type SceneNodeTransform,
} from "./scene-transform";
import type { Entity, Project } from "./protocol";
import {
  canExportAnimatedModel,
  canExportStaticModel,
  selectedModelEntities,
} from "./static-model-export-eligibility";

export {
  canExportAnimatedModel,
  canExportStaticModel,
} from "./static-model-export-eligibility";

const MAX_EXPORT_VERTICES = 400_000;
const MAX_EXPORT_SOURCE_BYTES = 24 * 1024 * 1024;
const MAX_EXPORT_GLB_BYTES = 32 * 1024 * 1024;
const MAX_SINGLE_GEOMETRY_BYTES = 12 * 1024 * 1024;
const MAX_SINGLE_GEOMETRY_VERTICES = 100_000;

type ExportMaterials =
  THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[];
type OwnedAppearance = {
  readonly geometry?: THREE.BufferGeometry;
  readonly textures?: readonly THREE.DataTexture[];
  readonly material?: ExportMaterials;
  readonly release?: () => void;
  readonly leasedBytes?: number;
};

type ExportSurface = {
  base: THREE.DataTexture;
  pbr: CatalogSurfaceTextures;
  /** The recolour baked into `base`, as the renderers draw it. */
  tint?: string;
};
type ExportSurfaceVariants = {
  readonly maps: LoadedSurfaceMaps;
  readonly textures: Map<string, ExportSurface>;
};
type ExportLoaders = {
  readonly assets: AssetGeometryLoader;
  readonly generated: GeneratedGeometryLoader;
  readonly surfaces: Map<string, ExportSurfaceVariants>;
};

async function loadExportSurface(
  assignment: NamedSurfaceAssignment,
  loaders: ExportLoaders,
  signal?: AbortSignal,
  tint?: string,
) {
  const surface = findSurfaceMaterial(assignment.id);
  if (!surface) throw Error("A surface material is unavailable.");
  let variants = loaders.surfaces.get(surface.sha256);
  let mapsBytes = 0;
  if (!variants) {
    const maps = await loadSurfaceMaterial(surface.id, signal);
    variants = { maps, textures: new Map() };
    loaders.surfaces.set(surface.sha256, variants);
    mapsBytes = maps.byteLength;
  }
  const key = `${surfaceSamplerKey(assignment)}${tint === undefined ? "" : `:${tint}`}`;
  let appearance = variants.textures.get(key);
  if (!appearance) {
    const maps = surfaceMapsForAssignment(
      tintSurfaceMaps(variants.maps, tint),
      assignment,
    );
    appearance = {
      base: createAssetDataTexture(maps.base),
      pbr: createCatalogSurface(maps.surface),
      tint,
    };
    const previous = variants.textures.values().next().value;
    const sameBase = [...variants.textures.values()].find(
      (variant) => variant.tint === tint,
    );
    if (previous) {
      // GLTFExporter deduplicates embedded images by their shared source.
      if (sameBase) appearance.base.source = sameBase.base.source;
      if (appearance.pbr.normal && previous.pbr.normal)
        appearance.pbr.normal.source = previous.pbr.normal.source;
      if (appearance.pbr.packed && previous.pbr.packed)
        appearance.pbr.packed.source = previous.pbr.packed.source;
    }
    variants.textures.set(key, appearance);
  }
  return { appearance, mapsBytes };
}

function geometryBytes(geometry: THREE.BufferGeometry): number {
  let bytes = 0;
  for (const attribute of Object.values(geometry.attributes)) {
    if (!ArrayBuffer.isView(attribute.array))
      throw new Error("The model contains an unsupported geometry attribute.");
    bytes += attribute.array.byteLength;
  }
  if (geometry.index) bytes += geometry.index.array.byteLength;
  return bytes;
}

function stripRendererFormationAttributes(
  geometry: THREE.BufferGeometry,
): void {
  for (const name of [
    "formationPosition",
    "formationColor",
    "aFrom",
    "aFromColor",
    GENERATED_SURFACE_ATTRIBUTE,
  ])
    geometry.deleteAttribute(name);
}

function disposeExportMaterials(material: ExportMaterials | undefined) {
  if (Array.isArray(material)) material.forEach((entry) => entry.dispose());
  else material?.dispose();
}

function generatedExportMaterials(
  geometry: THREE.BufferGeometry,
  textures?: ReadonlyMap<string | undefined, ExportSurface>,
): ExportMaterials {
  const spans = generatedMaterialSpans(geometry);
  if (!spans?.length)
    return new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.76,
      metalness: 0.02,
    });

  const materials: THREE.MeshStandardMaterial[] = [];
  const materialIndices = new Map<string, number>();
  for (const { start, count, name, roughness, metalness } of spans) {
    const texture = textures?.get(name);
    const key = JSON.stringify([name, roughness, metalness]);
    let index = materialIndices.get(key);
    if (index === undefined) {
      index = materials.length;
      materialIndices.set(key, index);
      const material = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness,
        metalness,
        map: texture?.base ?? null,
      });
      if (texture) applyCatalogSurface(material, texture.pbr);
      if (name) material.name = name;
      materials.push(material);
    }
    geometry.addGroup(start, count, index);
  }
  return materials;
}

function tintVertexColors(
  geometry: THREE.BufferGeometry,
  color: string,
  strength = 1,
) {
  const colors = geometry.getAttribute("color");
  if (!colors) return;
  const tint = new THREE.Color(color);
  for (let index = 0; index < colors.count; index++)
    colors.setXYZ(
      index,
      strength === 1
        ? tint.r
        : THREE.MathUtils.lerp(colors.getX(index), tint.r, strength),
      strength === 1
        ? tint.g
        : THREE.MathUtils.lerp(colors.getY(index), tint.g, strength),
      strength === 1
        ? tint.b
        : THREE.MathUtils.lerp(colors.getZ(index), tint.b, strength),
    );
  colors.needsUpdate = true;
}

function setLocalTransform(
  object: THREE.Object3D,
  source: SceneNodeTransform,
  localMatrix: THREE.Matrix4,
): void {
  // GLTFExporter switches every node to TRS when any clip is supplied. Use
  // authored components directly so zero or signed scales need no decomposition.
  object.position.fromArray(source.position);
  object.rotation.set(...(source.rotation ?? [0, 0, 0]), "XYZ");
  object.scale.fromArray(source.scale);
  object.matrix.copy(localMatrix);
  object.matrixAutoUpdate = false;
  object.matrixWorldNeedsUpdate = true;
}

function assertExportableMatrix(matrix: THREE.Matrix4): void {
  const e = matrix.elements;
  if (
    e.length !== 16 ||
    !e.every(Number.isFinite) ||
    e[3] !== 0 ||
    e[7] !== 0 ||
    e[11] !== 0 ||
    e[15] !== 1
  )
    throw new Error("The scene contains a transform that cannot be exported.");
}

function insertSelectedHierarchy(
  project: Project,
  entity: Entity,
  resolved: ReturnType<typeof resolveSceneTransforms>,
  root: THREE.Scene,
  groups: Map<string, THREE.Group>,
): THREE.Object3D {
  const chain: string[] = [];
  let parentId = entity.parentId ?? null;
  while (parentId) {
    const groupNode = resolved.groups.get(parentId);
    const sourceGroup = project.groups?.find((group) => group.id === parentId);
    if (!groupNode || !sourceGroup)
      throw new Error("The scene hierarchy is incomplete.");
    chain.push(parentId);
    parentId = sourceGroup.parentId ?? null;
  }
  chain.reverse();

  let parent: THREE.Object3D = root;
  for (const id of chain) {
    let child = groups.get(id);
    if (!child) {
      const source = project.groups?.find((group) => group.id === id);
      const node = resolved.groups.get(id);
      if (!source || !node)
        throw new Error("The scene hierarchy is incomplete.");
      assertExportableMatrix(node.localMatrix);
      child = new THREE.Group();
      child.name = source.label.trim();
      setLocalTransform(child, source, node.localMatrix);
      groups.set(id, child);
      parent.add(child);
    } else if (child.parent !== parent) {
      throw new Error("The scene hierarchy contains conflicting parents.");
    }
    parent = child;
  }
  return parent;
}

async function loadAppearance(
  entity: Entity,
  loaders: ExportLoaders,
  signal?: AbortSignal,
): Promise<OwnedAppearance> {
  const recipe = entity.geometry;
  if (entity.surface && !entity.surfaceSlots && recipe?.kind !== "asset") {
    const hash =
      recipe?.kind === "generated" ? recipe.model?.sha256 : undefined;
    if (recipe?.kind === "generated" && !hash)
      throw Error("The generated model is not finished.");
    const loaded = hash
      ? await loaders.generated.load(hash, { signal })
      : undefined;
    let geometry: THREE.BufferGeometry | undefined;
    let material: THREE.MeshStandardMaterial | undefined;
    try {
      geometry =
        (loaded && cloneOwnedGeometry(loaded.geometry)) ??
        entityGeometry(entity);
      const { appearance, mapsBytes } = await loadExportSurface(
        entity.surface,
        loaders,
        signal,
        wholeSurfaceTint(recipe),
      );
      geometry = prepareAssignedSurfaceMaterialGeometry(
        geometry,
        entity.surface,
      );
      geometry.clearGroups();
      material = new THREE.MeshStandardMaterial({ map: appearance.base });
      applyCatalogSurface(material, appearance.pbr);
      return {
        geometry,
        material,
        release: loaded?.release,
        leasedBytes: (loaded?.byteLength ?? 0) + mapsBytes,
      };
    } catch (error) {
      material?.dispose();
      geometry?.dispose();
      loaded?.release();
      throw error;
    }
  }
  if (recipe?.kind === "asset") {
    const loaded = await loaders.assets.load(recipe.assetId, { signal });
    let geometry: THREE.BufferGeometry | undefined;
    const textures: THREE.DataTexture[] = [];
    let material: THREE.MeshStandardMaterial | undefined;
    try {
      geometry = cloneOwnedGeometry(loaded.geometry);
      geometry.deleteAttribute(CATALOG_EMISSION_ATTRIBUTE);
      if (recipe.partEdits?.length) {
        const rig = loaded.articulation?.createInstance({
          partEdits: recipe.partEdits,
          tint: recipe.tint,
        });
        if (!rig)
          throw new Error(
            "The selected catalog model has no editable source parts.",
          );
        try {
          rig.applyPartEdits(geometry, loaded.baseColorTexture);
        } finally {
          rig.dispose();
        }
      } else if (recipe.tint) tintVertexColors(geometry, recipe.tint);
      if (!recipe.tint && loaded.baseColorTexture)
        textures.push(createAssetDataTexture(loaded.baseColorTexture));
      material = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        side: catalogAssetMaterialSide(geometry),
        map: textures[0] ?? null,
      });
      const surface = loaded.surface && createCatalogSurface(loaded.surface);
      if (surface?.normal) textures.push(surface.normal);
      if (surface?.packed) textures.push(surface.packed);
      if (surface?.emissive) textures.push(surface.emissive);
      applyCatalogSurface(material, surface);
      return {
        geometry,
        textures,
        material,
        release: loaded.release,
        leasedBytes: loaded.byteLength,
      };
    } catch (error) {
      material?.dispose();
      for (const texture of textures) texture.dispose();
      geometry?.dispose();
      loaded.release();
      throw error;
    }
  }

  if (recipe?.kind === "generated") {
    const hash = recipe.model?.sha256;
    if (!hash) throw new Error("The generated model is not finished.");
    const loaded = await loaders.generated.load(hash, { signal });
    let geometry: THREE.BufferGeometry | undefined;
    let material: ExportMaterials | undefined;
    try {
      geometry = cloneOwnedGeometry(loaded.geometry);
      if (recipe.tint) tintVertexColors(geometry, recipe.tint);
      let mapsBytes = 0;
      const textures = new Map<string | undefined, ExportSurface>();
      const spans = resolveSurfaceMaterialSpans(
        geometry,
        entity.surfaceSlots,
        entity.surface,
      );
      if (spans) {
        for (const span of spans) {
          if (!span.surface) continue;
          const loadedSurface = await loadExportSurface(
            span.surface,
            loaders,
            signal,
          );
          textures.set(span.name, loadedSurface.appearance);
          mapsBytes += loadedSurface.mapsBytes;
        }
        geometry = prepareAssignedSurfaceMaterialSpans(geometry, spans);
      }
      if (!spans && entity.surface) {
        const { appearance, mapsBytes: loadedBytes } = await loadExportSurface(
          entity.surface,
          loaders,
          signal,
          wholeSurfaceTint(recipe),
        );
        geometry = prepareAssignedSurfaceMaterialGeometry(
          geometry,
          entity.surface,
        );
        geometry.clearGroups();
        material = new THREE.MeshStandardMaterial({ map: appearance.base });
        applyCatalogSurface(material, appearance.pbr);
        mapsBytes += loadedBytes;
      } else {
        material = generatedExportMaterials(geometry, textures);
      }
      return {
        geometry,
        material,
        release: loaded.release,
        leasedBytes: loaded.byteLength + mapsBytes,
      };
    } catch (error) {
      disposeExportMaterials(material);
      geometry?.dispose();
      loaded.release();
      throw error;
    }
  }

  const geometry = entityGeometry(entity);
  try {
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.76,
      metalness: 0.02,
    });
    return { geometry, material };
  } catch (error) {
    geometry.dispose();
    throw error;
  }
}

async function withModelScene<T>(
  project: Project,
  entityId: string | undefined,
  useScene: (
    scene: THREE.Scene,
    meshes: ReadonlyMap<string, THREE.Mesh>,
    resolved: ResolvedScene,
  ) => T | Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  if (!canExportStaticModel(project, entityId))
    throw new Error(
      "Finish every selected object before exporting a static model.",
    );

  const entities = selectedModelEntities(project, entityId);
  const { provenance } = await readCatalogProvenance(
    referencedCatalogIds(entities),
    { signal },
  );
  signal?.throwIfAborted();
  const resolved = resolveSceneTransforms(project);
  const loaders: ExportLoaders = {
    surfaces: new Map(),
    assets: new AssetGeometryLoader({
      maxCacheEntries: 2,
      maxCacheBytes: MAX_EXPORT_SOURCE_BYTES,
      maxGeometryBytes: MAX_SINGLE_GEOMETRY_BYTES,
      maxVertices: MAX_SINGLE_GEOMETRY_VERTICES,
    }),
    generated: new GeneratedGeometryLoader({
      maxCacheEntries: 2,
      maxCacheBytes: MAX_EXPORT_SOURCE_BYTES,
      maxGeometryBytes: MAX_SINGLE_GEOMETRY_BYTES,
      maxVertices: MAX_SINGLE_GEOMETRY_VERTICES,
    }),
  };
  const scene = new THREE.Scene();
  scene.name = "Orbsie Scene";
  const groupNodes = new Map<string, THREE.Group>();
  const meshes = new Map<string, THREE.Mesh>();
  const appearances: OwnedAppearance[] = [];
  let sourceBytes = 0;
  let totalVertices = 0;

  try {
    for (const entity of entities) {
      signal?.throwIfAborted();
      const parent =
        entity.geometry?.kind === "decal"
          ? scene
          : insertSelectedHierarchy(
              project,
              entity,
              resolved,
              scene,
              groupNodes,
            );
      const node = resolved.entities.get(entity.id);
      if (!node)
        throw new Error("The selected object is missing from the scene.");
      assertExportableMatrix(node.localMatrix);

      const appearance = await loadAppearance(entity, loaders, signal);
      appearances.push(appearance);
      signal?.throwIfAborted();
      const geometry = appearance.geometry;
      const material = appearance.material;
      if (!geometry || !material)
        throw new Error("The selected object has no exportable geometry.");
      stripRendererFormationAttributes(geometry);
      const paletteColor = paletteColorForEntity(
        project.environment.artDirection,
        entity,
      );
      if (paletteColor)
        tintVertexColors(geometry, paletteColor, MATERIAL_ROLE_BLEND);
      const position = geometry.getAttribute("position");
      if (!position || position.count <= 0)
        throw new Error("The selected object has no vertices to export.");
      totalVertices += position.count;
      sourceBytes += geometryBytes(geometry);
      sourceBytes += appearance.leasedBytes ?? 0;
      for (const texture of appearance.textures ?? []) {
        const imageData = texture.image.data;
        if (!imageData || !ArrayBuffer.isView(imageData))
          throw new Error("The catalog texture has no bounded pixel data.");
        sourceBytes += imageData.byteLength;
      }
      if (
        position.count > MAX_EXPORT_VERTICES ||
        totalVertices > MAX_EXPORT_VERTICES ||
        sourceBytes > MAX_EXPORT_SOURCE_BYTES
      )
        throw new Error("This scene is too large for a bounded static export.");

      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = entity.label;
      setLocalTransform(mesh, entity, node.localMatrix);
      parent.add(mesh);
      meshes.set(entity.id, mesh);
    }
    for (const entity of entities) {
      if (entity.geometry?.kind !== "decal") continue;
      const { targetId } = entity.geometry;
      let mount: THREE.Object3D | undefined = meshes.get(targetId);
      if (!mount) {
        // A decal-only selection retains its authored placement without
        // exporting the target's mesh or baking the hierarchy into its UVs.
        const target = project.entities.find(({ id }) => id === targetId)!;
        const parent = insertSelectedHierarchy(
          project,
          target,
          resolved,
          scene,
          groupNodes,
        );
        mount = new THREE.Group();
        mount.name = target.label;
        setLocalTransform(
          mount,
          target,
          resolved.entities.get(targetId)!.localMatrix,
        );
        parent.add(mount);
      }
      mount.add(meshes.get(entity.id)!);
    }

    if (!entities.length)
      throw new Error("There is no complete geometry to export.");

    if (provenance.sources.length) {
      scene.userData = {
        catalogAttribution: {
          schemaVersion: provenance.schemaVersion,
          catalogVersion: provenance.catalogVersion,
          sources: provenance.sources,
        },
      };
    }

    scene.updateMatrixWorld(true);
    return await useScene(scene, meshes, resolved);
  } finally {
    for (const appearance of appearances) {
      appearance.geometry?.dispose();
      disposeExportMaterials(appearance.material);
      for (const texture of appearance.textures ?? []) texture.dispose();
      appearance.release?.();
    }
    loaders.assets.dispose();
    loaders.generated.dispose();
    for (const { textures } of loaders.surfaces.values())
      for (const { base, pbr } of textures.values()) {
        base.dispose();
        pbr.normal?.dispose();
        pbr.packed?.dispose();
      }
    scene.clear();
  }
}

/** Use one verified, resource-bounded snapshot for export or offscreen rendering. */
export async function withStaticModelScene<T>(
  project: Project,
  entityId: string | undefined,
  useScene: (scene: THREE.Scene) => T | Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  return withModelScene(project, entityId, (scene) => useScene(scene), signal);
}

async function exportGlb(
  scene: THREE.Scene,
  animations: THREE.AnimationClip[],
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  signal?.throwIfAborted();
  // Three's writer cannot be interrupted. Keep its resources alive until it
  // finishes and discard the result if the caller cancelled in the meantime.
  const exported = await new GLTFExporter()
    .parseAsync(scene, { binary: true, onlyVisible: false, animations })
    .finally(() => signal?.throwIfAborted());
  const kind = animations.length ? "animated" : "static";
  if (!(exported instanceof ArrayBuffer))
    throw new Error(`The ${kind} model exporter did not produce a binary GLB.`);
  if (exported.byteLength > MAX_EXPORT_GLB_BYTES)
    throw new Error(`The ${kind} model export exceeds its size limit.`);
  return exported;
}

/** Export the selected entity, or the complete scene, as a self-contained GLB. */
export async function exportStaticModel(
  project: Project,
  entityId?: string,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  return withStaticModelScene(
    project,
    entityId,
    (scene) => exportGlb(scene, [], signal),
    signal,
  );
}

/**
 * Export authored transform clips for independent playback. Rule triggers,
 * conditions, and other game actions remain in the standalone game.
 */
export async function exportAnimatedModel(
  project: Project,
  entityId?: string,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  signal?.throwIfAborted();
  if (!project?.game || !canExportAnimatedModel(project, entityId))
    throw new Error(
      "Finish every selected object and add a transform animation before exporting an animated model.",
    );
  const game = gameProgramSchema.parse(project.game);
  return withModelScene(
    project,
    entityId,
    (scene, meshes, resolved) =>
      exportGlb(
        scene,
        createTransformAnimationClips(game, meshes, resolved, signal),
        signal,
      ),
    signal,
  );
}
