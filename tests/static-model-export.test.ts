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
import { readFile } from "node:fs/promises";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { assetManifest } from "../src/lib/asset-catalog";
import {
  createGameProgramState,
  gameProgramSchema,
  stepGameProgram,
  type GameProgramAction,
  type GameProgramTrigger,
} from "../src/lib/game-program";
import { decodeGeneratedGeometry } from "../src/lib/generated-geometry-core";
import {
  BROWSER_MATERIAL_NAME_PREFIX,
  GENERATED_SURFACE_ATTRIBUTE,
  generatedMaterialSpans,
} from "../src/lib/generated-materials";
import { blankProject, type Entity, type Project } from "../src/lib/protocol";
import { runtimeEntityMatrix } from "../src/lib/scene-runtime";
import { resolveSceneTransforms } from "../src/lib/scene-transform";
import {
  canExportStaticModel,
  exportAnimatedModel,
  exportStaticModel,
  withStaticModelScene,
} from "../src/lib/static-model-export";
import { canExportAnimatedModel } from "../src/lib/static-model-export-eligibility";
import { catalogProvenanceForIds } from "../src/lib/server/catalog-provenance";
import {
  findSurfaceMaterial,
  surfaceMaterialPath,
} from "../src/lib/surface-materials";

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
  const componentCount = { SCALAR: 1, VEC3: 3, VEC4: 4 }[
    accessor.type as "SCALAR" | "VEC3" | "VEC4"
  ];
  return new Float32Array(
    glb.binary.buffer,
    glb.binary.byteOffset + byteOffset,
    accessor.count * componentCount,
  );
}

function trsMatrix(node: Record<string, any>) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3().fromArray(node.translation ?? [0, 0, 0]),
    new THREE.Quaternion().fromArray(node.rotation ?? [0, 0, 0, 1]),
    new THREE.Vector3().fromArray(node.scale ?? [1, 1, 1]),
  );
}

function sampleAccessor(
  glb: ReturnType<typeof readGlb>,
  sampler: { input: number; output: number },
  seconds: number,
) {
  const times = accessorFloats(glb, sampler.input);
  const values = accessorFloats(glb, sampler.output);
  const width = values.length / times.length;
  const next = times.findIndex((time) => time > seconds);
  if (next <= 0) {
    const index = next === 0 ? 0 : times.length - 1;
    return values.slice(index * width, (index + 1) * width);
  }
  const before = (next - 1) * width;
  const after = next * width;
  const mix = (seconds - times[next - 1]) / (times[next] - times[next - 1]);
  if (width === 4)
    return new THREE.Quaternion()
      .fromArray(values, before)
      .slerp(new THREE.Quaternion().fromArray(values, after), mix)
      .toArray();
  return new THREE.Vector3()
    .fromArray(values, before)
    .lerp(new THREE.Vector3().fromArray(values, after), mix)
    .toArray();
}

type TransformAction = Extract<
  GameProgramAction,
  { type: "animate_transform" }
>;

function positionTrack(entityId: string, duration = 1): TransformAction {
  return {
    type: "animate_transform",
    entityId,
    channel: "position",
    mode: "once",
    keyframes: [
      { seconds: 0, value: [0, 0, 0], easing: "linear" },
      { seconds: duration, value: [2, 0, 0], easing: "linear" },
    ],
  };
}

describe("GLB model export", () => {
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

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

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

  it("bakes independent local UVs for same-color spans that share one texture", async () => {
    const finish = findSurfaceMaterial("white-oak-grain")!;
    const path = `/${surfaceMaterialPath(finish)}`;
    const fetchProvenance = globalThis.fetch;
    const fetchMaps = vi.fn(
      async () => new Response(await readFile(`public${path}`)),
    );
    vi.stubGlobal("fetch", (url: RequestInfo | URL, init?: RequestInit) =>
      url === path ? fetchMaps() : fetchProvenance(url, init),
    );
    const geometry = new THREE.BufferGeometry();
    const triangle = [1, 2, 4, 5, 2, 4, 1, 6, 8];
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [...triangle, ...triangle, ...triangle],
        3,
      ),
    );
    geometry.setAttribute(
      "color",
      new THREE.Float32BufferAttribute(new Float32Array(27).fill(0.25), 3),
    );
    geometry.computeVertexNormals();
    geometry.userData.orbsieMaterialSpans = [
      { start: 0, name: `${BROWSER_MATERIAL_NAME_PREFIX}front` },
      { start: 3, name: `${BROWSER_MATERIAL_NAME_PREFIX}trim` },
      { start: 6 },
    ].map((span) => ({ ...span, count: 3, roughness: 0.5, metalness: 0 }));
    const release = vi.fn();
    loaderMocks.generated.mockResolvedValue({
      geometry,
      release,
      byteLength: 100,
    });
    const item = entity(
      "shell",
      "Curved shell",
      {
        kind: "generated",
        detail: "refined",
        collision: "none",
        job: {} as never,
        model: {
          version: 1,
          sha256: "a".repeat(64),
          bytes: 100,
          bounds: { min: [1, 2, 4], max: [5, 6, 8] },
          createdAt: "2026-12-01T00:00:00.000Z",
          source: "browser-manifold",
          kernelVersion: "3.3.2",
        },
      },
      {
        position: [9, 10, 11],
        rotation: [0, Math.PI / 3, 0],
        scale: [3, 2, 4],
        surface: { id: finish.id, repeatMeters: 4, projection: "yz" },
        surfaceSlots: [
          {
            slot: "front",
            surface: { id: finish.id, repeatMeters: 2, projection: "xy" },
          },
          {
            slot: "trim",
            surface: { id: finish.id, repeatMeters: 4, projection: "xz" },
          },
        ],
      },
    );
    const front = [0.5, 1, 2.5, 1, 0.5, 3];
    const trim = [0.25, 1, 1.25, 1, 0.25, 2];
    const fallback = [0.5, 1, 0.5, 1, 1.5, 2];
    await withStaticModelScene(projectWith([item]), undefined, (scene) => {
      const mesh = scene.getObjectByName(item.label) as THREE.Mesh<
        THREE.BufferGeometry,
        THREE.MeshStandardMaterial[]
      >;
      expect([...mesh.geometry.getAttribute("uv").array]).toEqual([
        ...front,
        ...trim,
        ...fallback,
      ]);
      expect(
        mesh.geometry.groups.map(({ start, count }) => [start, count]),
      ).toEqual([
        [0, 3],
        [3, 3],
        [6, 3],
      ]);
      expect(mesh.material[0].map).toBeTruthy();
      expect(
        mesh.material.every(({ map }) => map === mesh.material[0].map),
      ).toBe(true);
      expect(mesh.position.toArray()).toEqual(item.position);
      expect(mesh.scale.toArray()).toEqual(item.scale);
    });
    await withStaticModelScene(
      projectWith([{ ...item, surfaceSlots: undefined }]),
      undefined,
      (scene) => {
        const mesh = scene.getObjectByName(item.label) as THREE.Mesh;
        expect([...mesh.geometry.getAttribute("uv").array]).toEqual([
          ...fallback,
          ...fallback,
          ...fallback,
        ]);
      },
    );
    expect(fetchMaps).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledTimes(2);
    expect(geometry.hasAttribute("uv")).toBe(false);
    geometry.dispose();
  });

  it("bakes a recolour into an exported whole surface's base map", async () => {
    const finish = findSurfaceMaterial("satin-brass")!;
    const path = `/${surfaceMaterialPath(finish)}`;
    const fetchProvenance = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      async (url: RequestInfo | URL, init?: RequestInit) =>
        url === path
          ? new Response(await readFile(`public${path}`))
          : fetchProvenance(url, init),
    );
    const geometry = makeColoredBox([1, 1, 1]);
    loaderMocks.generated.mockResolvedValue({
      geometry,
      release: vi.fn(),
      byteLength: 100,
    });
    const gate = (id: string, tint?: string) =>
      entity(
        id,
        `Gate ${id}`,
        {
          kind: "generated",
          detail: "refined",
          collision: "none",
          job: {} as never,
          model: {
            version: 1,
            sha256: "b".repeat(64),
            bytes: 100,
            bounds: { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
            createdAt: "2026-12-01T00:00:00.000Z",
            source: "browser-manifold",
            kernelVersion: "3.3.2",
          },
          ...(tint && { tint }),
        },
        { surface: { id: finish.id, repeatMeters: 0.35 } },
      );
    const brass = gate("brass");
    const blue = gate("blue", "#3b7bd8");
    // A procedural finish keeps its own colours, as it always rendered.
    const plank = entity(
      "plank",
      "Plank",
      { kind: "platform", detail: "refined", tint: "#3b7bd8" },
      { surface: { id: finish.id, repeatMeters: 0.35 } },
    );
    const mean = (texture: THREE.Texture | null) => {
      const data = (texture?.image as { data: Uint8Array }).data;
      const sum = [0, 0, 0];
      for (let offset = 0; offset < data.length; offset += 4)
        for (let channel = 0; channel < 3; channel++)
          sum[channel] += data[offset + channel];
      return sum.map((value) => value / (data.length / 4));
    };
    await withStaticModelScene(
      projectWith([brass, blue, plank]),
      undefined,
      (scene) => {
        const [brassMaterial, blueMaterial, plankMaterial] = [
          brass,
          blue,
          plank,
        ].map(
          ({ label }) =>
            (scene.getObjectByName(label) as THREE.Mesh)
              .material as THREE.MeshStandardMaterial,
        );
        const [r, g, b] = mean(blueMaterial.map);
        expect(b).toBeGreaterThan(r * 1.6);
        expect(b).toBeGreaterThan(110);
        const [brassR, , brassB] = mean(brassMaterial.map);
        expect(brassR).toBeGreaterThan(brassB);
        expect(blueMaterial.map?.source).not.toBe(brassMaterial.map?.source);
        expect(mean(plankMaterial.map)).toEqual(mean(brassMaterial.map));
        // The sheen maps are the material's own, shared by both gates.
        expect(blueMaterial.roughnessMap?.source).toBe(
          brassMaterial.roughnessMap?.source,
        );
        expect(blueMaterial.normalMap?.source).toBe(
          brassMaterial.normalMap?.source,
        );
      },
    );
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

  it.each(["static", "animated"])("%s GLB provenance", async (kind) => {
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
    const project = projectWith([catalogEntity, generatedEntity]);
    const glb = readGlb(
      kind === "static"
        ? await exportStaticModel(project)
        : await exportAnimatedModel({
            ...project,
            game: gameProgramSchema.parse({
              rules: [
                {
                  id: "lift",
                  trigger: { type: "start" },
                  actions: [positionTrack(generatedEntity.id)],
                },
              ],
            }),
          }),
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

  it("keeps static GLBs animation-free and rejects exports without a binary result", async () => {
    const active = entity("active", "Active");
    const still = entity("still", "Still");
    const draft = entity("draft", "Draft", undefined, { stage: "coarse" });
    const game = gameProgramSchema.parse({
      rules: [
        {
          id: "rise",
          trigger: { type: "start" },
          actions: [positionTrack(active.id)],
        },
      ],
    });
    const project = { ...projectWith([active, still]), game };
    expect(canExportAnimatedModel(project)).toBe(true);
    expect(canExportAnimatedModel(project, active.id)).toBe(true);
    expect(canExportAnimatedModel(project, still.id)).toBe(false);
    expect(canExportAnimatedModel(project, "missing")).toBe(false);
    expect(canExportAnimatedModel(projectWith([active]))).toBe(false);
    expect(canExportAnimatedModel({ ...project, entities: [still] })).toBe(
      false,
    );
    const partial = { ...project, entities: [active, draft] };
    expect(canExportAnimatedModel(partial)).toBe(false);
    expect(canExportAnimatedModel(partial, active.id)).toBe(true);

    expect(
      readGlb(await exportStaticModel(project)).json.animations,
    ).toBeUndefined();
    const writer = vi.spyOn(GLTFExporter.prototype, "parseAsync");
    await expect(exportAnimatedModel(project, still.id)).rejects.toThrow(
      /transform animation/,
    );
    await expect(exportAnimatedModel(partial)).rejects.toThrow(
      /selected object/,
    );
    expect(writer).not.toHaveBeenCalled();
    writer.mockResolvedValueOnce({});
    await expect(exportStaticModel(project)).rejects.toThrow(
      /static model exporter did not produce a binary GLB/,
    );
    writer.mockResolvedValueOnce({});
    await expect(exportAnimatedModel(project)).rejects.toThrow(
      /animated model exporter did not produce a binary GLB/,
    );
  });

  it("binds duplicate labels by entity and matches nested runtime transforms throughout a ping-pong clip", async () => {
    const label = "Repeated [part].01";
    const still = entity("still", label, undefined, {
      parentId: "inner",
      position: [3, -1, 4],
      rotation: [0.21, -0.35, 0.6],
      scale: [1.2, -0.6, 0],
    });
    const active = entity("active", label, undefined, {
      parentId: "inner",
      position: [-1, 0.5, 0.3],
      rotation: [-0.3, 0.7, 0.2],
      scale: [0.5, 1.1, 1.2],
    });
    const project = {
      ...projectWith(
        [still, active],
        [
          {
            id: "outer",
            label: "Outer",
            position: [5, -2, 3],
            rotation: [0.3, -0.7, 0.2],
            scale: [2, 0.7, 1.4],
          },
          {
            id: "inner",
            label: "Inner",
            parentId: "outer",
            position: [-2, 3, 1],
            rotation: [-0.2, 0.4, 0.3],
            scale: [1.3, 0.7, 0.9],
          },
        ],
      ),
      game: gameProgramSchema.parse({
        rules: [
          {
            id: "open",
            trigger: { type: "click", entityId: still.id },
            actions: [
              {
                type: "animate_transform",
                entityId: active.id,
                channel: "position",
                mode: "ping-pong",
                keyframes: [
                  { seconds: 0, value: [2, 1, -1], easing: "ease-in-out" },
                  { seconds: 0.73, value: [6, -2, 3] },
                  { seconds: 2, value: [-1, 4, 0] },
                ],
              },
              {
                type: "animate_transform",
                entityId: active.id,
                channel: "rotation",
                mode: "ping-pong",
                keyframes: [
                  {
                    seconds: 0,
                    value: [0.4, -0.8, 0.25],
                    easing: "ease-in-out",
                  },
                  {
                    seconds: 2,
                    value: [2 * Math.PI + 1.1, 2.5 * Math.PI, -1.8 * Math.PI],
                  },
                ],
              },
              {
                type: "animate_transform",
                entityId: active.id,
                channel: "scale",
                mode: "ping-pong",
                keyframes: [
                  { seconds: 0, value: [0.8, 1, 1.3], easing: "ease-in-out" },
                  { seconds: 2, value: [1.6, 0.7, 0.9] },
                ],
              },
            ],
          },
        ],
      }),
    };
    const scene = resolveSceneTransforms(project);
    const glb = readGlb(await exportAnimatedModel(project));
    const { nodes, animations } = glb.json;
    expect(animations).toHaveLength(1);
    const [clip] = animations;
    expect(clip).toMatchObject({
      name: "open",
      extras: { orbsie: { playback: "repeat" } },
    });
    const outer = nodes.find(
      (node: Record<string, any>) => node.name === "Outer",
    );
    const [innerIndex] = outer.children;
    const inner = nodes[innerIndex];
    expect(inner.name).toBe("Inner");
    const [stillIndex, activeIndex] = inner.children;
    expect(nodes[stillIndex].name).toBe(label);
    expect(nodes[activeIndex].name).toBe(label);
    expect(clip.channels).toHaveLength(3);
    const samplers = new Map<string, { input: number; output: number }>();
    for (const { target, sampler } of clip.channels) {
      expect(target.node).toBe(activeIndex);
      const track = clip.samplers[sampler];
      expect(track.interpolation).toBe("LINEAR");
      const times = accessorFloats(glb, track.input);
      expect(times[0]).toBe(0);
      expect(times.at(-1)).toBe(4);
      expect(times).toContain(2);
      expect(
        times.every((time, index) => index === 0 || time > times[index - 1]),
      ).toBe(true);
      expect(glb.json.accessors[track.output].count).toBe(times.length);
      expect(glb.json.accessors[track.output].type).toBe(
        target.path === "rotation" ? "VEC4" : "VEC3",
      );
      samplers.set(target.path, track);
    }
    expect([...samplers.keys()]).toEqual(["translation", "rotation", "scale"]);
    expect(accessorFloats(glb, samplers.get("translation")!.input)).toContain(
      Math.fround(0.73),
    );

    for (const [node, source] of [
      [outer, scene.groups.get("outer")!],
      [inner, scene.groups.get("inner")!],
      [nodes[stillIndex], scene.entities.get(still.id)!],
      [nodes[activeIndex], scene.entities.get(active.id)!],
    ] as const) {
      expect(node.matrix).toBeUndefined();
      expect(trsMatrix(node).elements).toEqual(source.localMatrix.elements);
    }

    const parentWorld = trsMatrix(outer).multiply(trsMatrix(inner));
    const state = stepGameProgram(
      project.game,
      createGameProgramState(project.game),
      {
        type: "click",
        entityId: still.id,
      },
    );
    for (const time of [
      0, 0.0713, 0.269, 0.512, 0.73, 1.032, 1.558, 2, 2.193, 3.381, 3.943, 4,
    ]) {
      const local = Object.fromEntries(
        [...samplers].map(([path, sampler]) => [
          path,
          sampleAccessor(glb, sampler, time),
        ]),
      );
      const exported = parentWorld.clone().multiply(trsMatrix(local));
      const runtime = stepGameProgram(project.game, state, {
        type: "tick",
        delta: time,
      });
      const expected = runtimeEntityMatrix(
        scene,
        active,
        time,
        runtime.entityOverrides[active.id],
      );
      expect(exported.elements).toEqual(
        expected.elements.map((value) => expect.closeTo(value, 2)),
      );
    }

    const selected = readGlb(await exportAnimatedModel(project, active.id));
    expect(selected.json.nodes).toHaveLength(3);
    expect(
      selected.json.nodes.filter(
        (node: Record<string, any>) => node.mesh !== undefined,
      ),
    ).toHaveLength(1);
    expect(selected.json.animations[0].channels).toHaveLength(3);
    const target = selected.json.animations[0].channels[0].target.node;
    expect(selected.json.nodes[target].translation).toEqual(active.position);
  });

  it("exports clips for each trigger type and groups only compatible channels", async () => {
    const id = "actor";
    const other = "other";
    const triggers: GameProgramTrigger[] = [
      { type: "start" },
      { type: "click", entityId: id },
      { type: "collision", entityId: id },
      { type: "collect", entityId: id },
      { type: "object-contact", firstId: id, secondId: other, phase: "enter" },
      { type: "input", action: "jump" },
      { type: "timer", seconds: 7, repeat: true },
      { type: "countdown", name: "gate" },
    ];
    const turn = (seconds: number): TransformAction => ({
      ...positionTrack(id, seconds),
      channel: "rotation",
      mode: "loop",
      keyframes: [
        { seconds: 0, value: [0, 0, 0], easing: "linear" },
        { seconds, value: [0, 2 * Math.PI, 0], easing: "linear" },
      ],
    });
    const game = gameProgramSchema.parse({
      rules: [
        ...triggers.map((trigger) => ({
          id: trigger.type,
          trigger,
          conditions: [
            { operand: { type: "score" }, comparison: "gt", value: 500 },
          ],
          actions: [positionTrack(id)],
        })),
        {
          id: "combined",
          trigger: { type: "input", action: "up" },
          actions: [
            positionTrack(id),
            positionTrack(other, 2),
            positionTrack(id, 1.5),
            turn(3),
            {
              ...positionTrack(id, 3),
              mode: "loop",
              keyframes: [
                { seconds: 0, value: [0, 0, 0] },
                { seconds: 1, value: [2, 0, 0] },
                { seconds: 3, value: [0, 0, 0] },
              ],
            },
            turn(6),
            { type: "stop_motion", entityId: id },
          ],
        },
      ],
    });
    const glb = readGlb(
      await exportAnimatedModel({
        ...projectWith([entity(id, "Actor"), entity(other, "Other")]),
        game,
      }),
    );
    const clips = glb.json.animations;
    expect(clips.map(({ name }: { name: string }) => name)).toEqual([
      ...triggers.map((trigger) => trigger.type),
      "combined (1)",
      "combined (2)",
      "combined (3)",
      "combined (4)",
    ]);
    expect(
      clips
        .slice(triggers.length)
        .map((clip: Record<string, any>) =>
          clip.samplers.map(({ input }: { input: number }) =>
            accessorFloats(glb, input).at(-1),
          ),
        ),
    ).toEqual([[1, 2], [1.5], [3, 3], [6]]);
    for (const clip of clips) {
      for (const { input } of clip.samplers)
        expect(accessorFloats(glb, input)[0]).toBe(0);
    }
    expect(clips.at(-1).extras).toEqual({ orbsie: { playback: "repeat" } });
  });

  it("bounds animation samples and rejects unrepresentable Float32 timestamps", async () => {
    const id = "actor";
    const track: TransformAction = {
      ...positionTrack(id),
      mode: "ping-pong",
      channel: "rotation",
      keyframes: Array.from({ length: 16 }, (_, seconds) => {
        const angle = (seconds % 2 === 0 ? -64 : 64) * Math.PI;
        return { seconds, value: [angle, angle, angle], easing: "ease-in-out" };
      }),
    };
    function withTracks(actions: TransformAction[]) {
      return {
        ...projectWith([entity(id, "Actor")]),
        game: gameProgramSchema.parse({
          rules: [{ id: "dense", trigger: { type: "start" }, actions }],
        }),
      };
    }
    const writer = vi.spyOn(GLTFExporter.prototype, "parseAsync");
    await expect(
      exportAnimatedModel(withTracks([track, track])),
    ).rejects.toThrow(/sample limit/);
    await expect(
      exportAnimatedModel(
        withTracks([
          {
            ...track,
            keyframes: [
              track.keyframes[0],
              { ...track.keyframes[0], seconds: 3499.98 },
              { ...track.keyframes[1], seconds: 3500 },
            ],
          },
        ]),
      ),
    ).rejects.toThrow(/Float32 precision/);
    expect(writer).not.toHaveBeenCalled();
  });

  it("propagates cancellation before loading, during an asset load, and after GLB serialization", async () => {
    const id = "active";
    const game = gameProgramSchema.parse({
      rules: [
        {
          id: "rise",
          trigger: { type: "start" },
          actions: [positionTrack(id)],
        },
      ],
    });
    const asset = entity(id, "Catalog asset", {
      kind: "asset",
      assetId: "kenney.nature.tree-default",
      detail: "refined",
    });
    const project = { ...projectWith([asset]), game };
    const reason = new Error("Cancelled export");
    const originalWriter = GLTFExporter.prototype.parseAsync;
    const writer = vi.spyOn(GLTFExporter.prototype, "parseAsync");
    await expect(
      exportAnimatedModel(project, undefined, AbortSignal.abort(reason)),
    ).rejects.toBe(reason);
    expect(fetch).not.toHaveBeenCalled();
    expect(loaderMocks.asset).not.toHaveBeenCalled();
    expect(writer).not.toHaveBeenCalled();

    const loading = new AbortController();
    const release = vi.fn();
    const geometry = makeColoredBox([0, 1, 0]);
    loaderMocks.asset.mockImplementationOnce(async (_id, options) => {
      expect(options.signal).toBe(loading.signal);
      loading.abort(reason);
      return { geometry, release };
    });
    await expect(
      exportAnimatedModel(project, undefined, loading.signal),
    ).rejects.toBe(reason);
    expect(release).toHaveBeenCalledOnce();
    expect(writer).not.toHaveBeenCalled();
    geometry.dispose();

    const serializing = new AbortController();
    writer.mockImplementationOnce(async function (this: GLTFExporter, ...args) {
      const result = await originalWriter.call(this, ...args);
      serializing.abort(reason);
      return result;
    });
    const procedural = { ...projectWith([entity(id, "Procedural")]), game };
    await expect(
      exportAnimatedModel(procedural, id, serializing.signal),
    ).rejects.toBe(reason);
    expect(writer).toHaveBeenCalledOnce();
  });
});
