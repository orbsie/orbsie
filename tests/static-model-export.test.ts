import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { assetManifest } from "../src/lib/asset-catalog";
import { decodeGeneratedGeometry } from "../src/lib/generated-geometry-core";
import {
  BROWSER_MATERIAL_NAME_PREFIX,
  GENERATED_SURFACE_ATTRIBUTE,
  generatedMaterialSpans,
} from "../src/lib/generated-materials";
import { blankProject, type Entity, type Project } from "../src/lib/protocol";
import { resolveSceneTransforms } from "../src/lib/scene-transform";
import {
  canExportStaticModel,
  exportStaticModel,
  withStaticModelScene,
} from "../src/lib/static-model-export";
import { catalogProvenanceForIds } from "../src/lib/server/catalog-provenance";

const loaderMocks = vi.hoisted(() => ({
  asset: vi.fn(),
  generated: vi.fn(),
}));

vi.mock("../src/lib/asset-geometry", () => ({
  AssetGeometryLoader: class {
    load(...args: unknown[]) {
      return loaderMocks.asset(...args);
    }
    dispose() {}
  },
}));

vi.mock("../src/lib/generated-geometry", () => ({
  GeneratedGeometryLoader: class {
    load(...args: unknown[]) {
      return loaderMocks.generated(...args);
    }
    dispose() {}
  },
}));

class TestFileReader {
  result: ArrayBuffer | string | null = null;
  onloadend: ((event: ProgressEvent<FileReader>) => void) | null = null;

  readAsArrayBuffer(blob: Blob) {
    void blob.arrayBuffer().then((result) => {
      this.result = result;
      this.onloadend?.({} as ProgressEvent<FileReader>);
    });
  }
}

const fileReaderDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "FileReader",
);

function entity(
  id: string,
  label: string,
  geometry: Entity["geometry"] = {
    kind: "custom",
    detail: "refined",
    parts: [
      {
        shape: "box",
        position: [0, 0, 0],
        scale: [1, 1, 1],
        color: "#44aa66",
      },
    ],
  },
  overrides: Partial<Entity> = {},
): Entity {
  return {
    id,
    label,
    position: [0, 0, 0],
    scale: [1, 1, 1],
    color: "#ffffff",
    geometry,
    stage: "ready",
    ...overrides,
  };
}

function projectWith(entities: Entity[], groups?: Project["groups"]): Project {
  return { ...blankProject(), entities, ...(groups ? { groups } : {}) };
}

function makeColoredBox(color: readonly [number, number, number]) {
  const geometry = new THREE.BoxGeometry();
  const positions = geometry.getAttribute("position");
  const colors = new Float32Array(positions.count * 3);
  for (let index = 0; index < positions.count; index++)
    colors.set(color, index * 3);
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function readGlb(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2)
    throw new Error("Export was not a GLB 2.0 file.");
  let offset = 12;
  let jsonBytes: Uint8Array | undefined;
  let binary = new Uint8Array();
  while (offset < bytes.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) jsonBytes = chunk;
    if (type === 0x004e4942) binary = chunk;
    offset += 8 + length;
  }
  if (!jsonBytes) throw new Error("GLB is missing its JSON chunk.");
  return {
    json: JSON.parse(new TextDecoder().decode(jsonBytes).trim()) as Record<
      string,
      any
    >,
    binary,
  };
}

function accessorFloats(
  glb: ReturnType<typeof readGlb>,
  accessorIndex: number,
): Float32Array {
  const accessor = glb.json.accessors[accessorIndex];
  const bufferView = glb.json.bufferViews[accessor.bufferView];
  const byteOffset = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const componentCount = accessor.type === "VEC4" ? 4 : 3;
  return new Float32Array(
    glb.binary.buffer,
    glb.binary.byteOffset + byteOffset,
    accessor.count * componentCount,
  );
}

describe("static GLB model export", () => {
  beforeAll(() => {
    Object.defineProperty(globalThis, "FileReader", {
      configurable: true,
      value: TestFileReader,
    });
  });

  afterAll(() => {
    if (fileReaderDescriptor)
      Object.defineProperty(globalThis, "FileReader", fileReaderDescriptor);
    else delete (globalThis as { FileReader?: typeof FileReader }).FileReader;
  });

  beforeEach(() => {
    loaderMocks.asset.mockReset();
    loaderMocks.generated.mockReset();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, request: RequestInit) => {
        expect(path).toBe("/api/catalog/provenance");
        const { assetIds, includeLicenses } = JSON.parse(String(request.body));
        expect(includeLicenses).toBe(false);
        return Response.json({
          ...catalogProvenanceForIds(assetIds),
          licenseBytes: {},
        });
      }),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it("passes color, normal, and shared packed data maps into a static export", async () => {
    const geometry = makeColoredBox([1, 1, 1]);
    const release = vi.fn();
    const linear = {
      pixels: new Uint8Array([128, 128, 255, 255]),
      width: 1,
      height: 1,
      colorSpace: "",
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      magFilter: THREE.LinearFilter,
      minFilter: THREE.LinearFilter,
      generateMipmaps: false,
      channel: 0,
    };
    loaderMocks.asset.mockResolvedValue({
      geometry,
      baseColorTexture: { ...linear, colorSpace: "srgb" },
      surface: {
        normalTexture: linear,
        packedTexture: linear,
        roughness: 0.8,
        metalness: 0.25,
        normalScale: 0.5,
        occlusionStrength: 0.7,
      },
      release,
    });
    const item = entity("tool", "Textured tool", {
      kind: "asset",
      assetId: "kenney.nature.tree-default",
      detail: "refined",
    });
    await withStaticModelScene(projectWith([item]), undefined, (scene) => {
      const mesh = scene.getObjectByName(item.label) as THREE.Mesh;
      const material = mesh.material as THREE.MeshStandardMaterial;
      expect(material.map?.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(material.normalMap?.colorSpace).toBe(THREE.NoColorSpace);
      expect(material.normalScale.toArray()).toEqual([0.5, -0.5]);
      expect(material.roughnessMap?.colorSpace).toBe(THREE.NoColorSpace);
      expect(material.roughnessMap).toBe(material.metalnessMap);
      expect(material.aoMap).toBe(material.roughnessMap);
      expect(material.aoMapIntensity).toBe(0.7);
      expect(material).toMatchObject({ roughness: 0.8, metalness: 0.25 });
    });
    expect(release).toHaveBeenCalledOnce();
    geometry.dispose();
  });

  it("exports vertex colors and exact grouped transforms without flattening shear", async () => {
    const object = entity("leaf", "Rotated Box");
    object.parentId = "wide-parent";
    object.rotation = [0, Math.PI / 4, 0];
    const project = projectWith(
      [object],
      [
        {
          id: "wide-parent",
          label: "Wide Parent",
          position: [3, 1, -2],
          rotation: [0, 0, 0],
          scale: [2, 1, 1],
        },
      ],
    );

    const glb = readGlb(await exportStaticModel(project));
    const groupNode = glb.json.nodes.find(
      (node: Record<string, any>) => node.name === "Wide Parent",
    );
    const entityNode = glb.json.nodes.find(
      (node: Record<string, any>) => node.name === "Rotated Box",
    );
    expect(groupNode).toBeDefined();
    expect(entityNode).toBeDefined();
    expect(groupNode.children).toContain(glb.json.nodes.indexOf(entityNode));

    const exportedWorld = new THREE.Matrix4()
      .fromArray(groupNode.matrix)
      .multiply(new THREE.Matrix4().fromArray(entityNode.matrix));
    const expectedWorld =
      resolveSceneTransforms(project).entities.get("leaf")!.worldMatrix;
    expect(exportedWorld.elements).toEqual(
      expectedWorld.elements.map((value) => expect.closeTo(value, 7)),
    );
    // Nonuniform group scale and child rotation produce a sheared world basis.
    expect(
      Math.abs(exportedWorld.elements[0] * exportedWorld.elements[2]),
    ).toBeGreaterThan(0.5);

    const mesh = glb.json.meshes[entityNode.mesh];
    const colorAccessor = mesh.primitives[0].attributes.COLOR_0;
    expect(colorAccessor).toBeTypeOf("number");
    const color = new THREE.Color("#44aa66");
    expect(accessorFloats(glb, colorAccessor).slice(0, 3)).toEqual(
      new Float32Array([color.r, color.g, color.b]),
    );
    expect(glb.json.scenes[0].extras).toBeUndefined();
  });

  it("loads catalog and generated geometry, preserves catalog attribution, and strips formation-only attributes", async () => {
    const assetId = "kenney.nature.tree-default" as const;
    const assetGeometry = makeColoredBox([0, 1, 0]);
    assetGeometry.userData.orbsieAssetDoubleSided = true;
    assetGeometry.setAttribute(
      "formationPosition",
      new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 1], 3),
    );
    assetGeometry.setAttribute(
      "formationColor",
      new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0], 3),
    );
    const generatedGeometry = makeColoredBox([0, 0, 1]);
    generatedGeometry.setAttribute(
      "formationPosition",
      new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 1], 3),
    );
    generatedGeometry.setAttribute(
      "formationColor",
      new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0], 3),
    );
    const releaseAsset = vi.fn();
    const releaseGenerated = vi.fn();
    loaderMocks.asset.mockResolvedValue({
      geometry: assetGeometry,
      release: releaseAsset,
    });
    loaderMocks.generated.mockResolvedValue({
      geometry: generatedGeometry,
      release: releaseGenerated,
    });

    const catalogEntity = entity("catalog", "Tinted Catalog", {
      kind: "asset",
      assetId,
      detail: "refined",
      tint: "#ff0000",
    });
    const generatedEntity = entity("generated", "Generated Box", {
      kind: "generated",
      detail: "refined",
      collision: "none",
      tint: "#0000ff",
      model: {
        version: 1,
        sha256: "a".repeat(64),
        bytes: 64,
        bounds: { min: [0, 0, 0], max: [1, 1, 1] },
        createdAt: "2026-11-30T00:00:00.000Z",
        source: "local-blender",
        blenderVersion: "4.5",
      },
      job: {} as never,
    });
    const glb = readGlb(
      await exportStaticModel(projectWith([catalogEntity, generatedEntity])),
    );
    const catalogNode = glb.json.nodes.find(
      (node: Record<string, any>) => node.name === "Tinted Catalog",
    );
    const generatedNode = glb.json.nodes.find(
      (node: Record<string, any>) => node.name === "Generated Box",
    );
    const catalogPrimitive = glb.json.meshes[catalogNode.mesh].primitives[0];
    const generatedPrimitive =
      glb.json.meshes[generatedNode.mesh].primitives[0];
    expect(glb.json.materials[catalogPrimitive.material].doubleSided).toBe(
      true,
    );
    expect(
      glb.json.materials[generatedPrimitive.material].doubleSided,
    ).not.toBe(true);
    const catalogColors = accessorFloats(
      glb,
      catalogPrimitive.attributes.COLOR_0,
    );
    const generatedColors = accessorFloats(
      glb,
      generatedPrimitive.attributes.COLOR_0,
    );
    expect(catalogColors.slice(0, 3)).toEqual(new Float32Array([1, 0, 0]));
    expect(generatedColors.slice(0, 3)).toEqual(new Float32Array([0, 0, 1]));
    for (const primitive of [catalogPrimitive, generatedPrimitive]) {
      const attributeNames = Object.keys(primitive.attributes).map((name) =>
        name.toUpperCase(),
      );
      expect(attributeNames.some((name) => name.includes("FORMATION"))).toBe(
        false,
      );
    }

    const usedSource = assetManifest.sources.find((source) =>
      assetManifest.assets.some(
        (asset) => asset.id === assetId && asset.sourceId === source.sourceId,
      ),
    );
    expect(glb.json.scenes[0].extras.catalogAttribution.sources).toContainEqual(
      expect.objectContaining({ sourceId: usedSource!.sourceId }),
    );
    expect(releaseAsset).toHaveBeenCalledOnce();
    expect(releaseGenerated).toHaveBeenCalledOnce();
    assetGeometry.dispose();
    generatedGeometry.dispose();
  });

  it("preserves decoded material spans through static export", async () => {
    const source = new THREE.BoxGeometry().toNonIndexed();
    source.clearGroups();
    source.addGroup(0, 18, 0);
    source.addGroup(18, 18, 1);
    const materials = [
      new THREE.MeshStandardMaterial({
        name: `${BROWSER_MATERIAL_NAME_PREFIX}brass`,
        color: "#cc8844",
        roughness: 0.25,
        metalness: 0.9,
      }),
      new THREE.MeshStandardMaterial({
        name: `${BROWSER_MATERIAL_NAME_PREFIX}ceramic`,
        color: "#4488cc",
        roughness: 0.8,
        metalness: 0.0,
      }),
    ];
    const bytes = new Uint8Array(
      (await new GLTFExporter().parseAsync(new THREE.Mesh(source, materials), {
        binary: true,
      })) as ArrayBuffer,
    );
    source.dispose();
    materials.forEach((material) => material.dispose());
    const hash = Buffer.from(
      await crypto.subtle.digest("SHA-256", bytes),
    ).toString("hex");
    const geometry = await decodeGeneratedGeometry(bytes, hash, 500, 1_000_000);
    const spans = generatedMaterialSpans(geometry)!;
    expect(spans).toEqual([
      {
        start: 0,
        count: 18,
        name: `${BROWSER_MATERIAL_NAME_PREFIX}brass`,
        roughness: 0.25,
        metalness: 0.9,
      },
      {
        start: 18,
        count: 18,
        name: `${BROWSER_MATERIAL_NAME_PREFIX}ceramic`,
        roughness: 0.8,
        metalness: 0.0,
      },
    ]);
    const factors = geometry.getAttribute(GENERATED_SURFACE_ATTRIBUTE);
    expect(factors.getX(17)).toBeCloseTo(0.25);
    expect(factors.getY(17)).toBeCloseTo(0.9);
    expect(factors.getX(18)).toBeCloseTo(0.8);
    const colors = geometry.getAttribute("color");
    expect(colors.getX(17)).toBeGreaterThan(colors.getZ(17));
    expect(colors.getX(18)).toBeLessThan(colors.getZ(18));
    loaderMocks.generated.mockResolvedValue({
      geometry,
      release: () => geometry.dispose(),
      byteLength: bytes.byteLength,
    });
    const object = entity("two-part", "Two surfaces", {
      kind: "generated",
      detail: "refined",
      collision: "none",
      job: {} as never,
      model: {
        version: 1,
        sha256: hash,
        bytes: bytes.byteLength,
        bounds: { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
        createdAt: "2026-11-30T00:00:00.000Z",
        source: "browser-manifold",
        kernelVersion: "3.3.2",
      },
    });
    const result = readGlb(await exportStaticModel(projectWith([object])));
    expect(result.json.meshes[0].primitives).toHaveLength(2);
    expect(result.json.materials).toMatchObject(
      spans.map(({ name, roughness, metalness }) => ({
        name,
        pbrMetallicRoughness: {
          roughnessFactor: roughness,
          metallicFactor: metalness,
        },
      })),
    );
    for (const primitive of result.json.meshes[0].primitives)
      expect(primitive.attributes).not.toHaveProperty("_ORBSIESURFACE");
  });

  it("rejects empty, missing, partial, seed, coarse, and unfinished snapshots", async () => {
    const empty = blankProject();
    expect(canExportStaticModel(empty)).toBe(false);
    await expect(exportStaticModel(empty)).rejects.toThrow();

    const finished = entity("finished", "Finished");
    const coarse = entity("coarse", "Coarse", {
      kind: "custom",
      detail: "coarse",
      parts: [],
    });
    const project = projectWith([finished, coarse]);
    expect(canExportStaticModel(project)).toBe(false);
    expect(canExportStaticModel(project, "finished")).toBe(true);
    expect(canExportStaticModel(project, "missing")).toBe(false);
    await expect(exportStaticModel(project)).rejects.toThrow();
    expect(
      (await exportStaticModel(project, "finished")).byteLength,
    ).toBeGreaterThan(20);

    const unfinishedGenerated = entity("unfinished", "Unfinished", {
      kind: "generated",
      detail: "refined",
      collision: "none",
      job: {} as never,
    });
    expect(canExportStaticModel(projectWith([unfinishedGenerated]))).toBe(
      false,
    );
    expect(
      canExportStaticModel(
        projectWith([
          entity("no-geometry", "No Geometry", undefined, {
            geometry: undefined,
          }),
        ]),
      ),
    ).toBe(false);
    expect(
      canExportStaticModel(
        projectWith([entity("seed", "Seed", undefined, { stage: "seed" })]),
      ),
    ).toBe(false);
  });
});
