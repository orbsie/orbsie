/** An indexed two-joint strip with a rigid child and explicit bind matrices. */
export function catalogArticulationFixture(
  update?: (
    document: {
      buffers: { byteLength: number; uri?: string }[];
      meshes: Array<{
        primitives: Array<{
          attributes: {
            POSITION: number;
            JOINTS_0?: number;
            WEIGHTS_0?: number;
          };
        }>;
      }>;
      skins: { joints: number[]; inverseBindMatrices: number }[];
      nodes: Array<{
        name?: string;
        children?: number[];
        mesh?: number;
        skin?: number;
      }>;
      animations: Array<{
        name: string;
        samplers: Array<{
          input: number;
          output: number;
          interpolation: string;
        }>;
        channels: Array<{
          sampler: number;
          target: { node: number; path: string };
        }>;
      }>;
    },
    binary: Uint8Array,
  ) => void,
): Uint8Array {
  const chunks: Uint8Array[] = [];
  const bufferViews: {
    buffer: number;
    byteOffset: number;
    byteLength: number;
  }[] = [];
  const accessors: {
    bufferView: number;
    componentType: number;
    type: string;
    count: number;
    min?: number[];
    max?: number[];
  }[] = [];
  let byteLength = 0;
  function accessor(
    values: Float32Array | Uint8Array | Uint16Array,
    type: string,
    count: number,
    bounds?: { min: number[]; max: number[] },
  ) {
    const bytes = new Uint8Array(
      values.buffer,
      values.byteOffset,
      values.byteLength,
    );
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    const bufferView = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: byteLength,
      byteLength: bytes.length,
    });
    chunks.push(padded);
    byteLength += padded.length;
    const componentType =
      values instanceof Float32Array
        ? 5126
        : values instanceof Uint16Array
          ? 5123
          : 5121;
    accessors.push({ bufferView, componentType, type, count, ...bounds });
    return accessors.length - 1;
  }

  const position = accessor(
    new Float32Array([-0.35, 0, 0, 0.35, 0, 0, -0.35, 1.4, 0, 0.35, 1.4, 0]),
    "VEC3",
    4,
    { min: [-0.35, 0, 0], max: [0.35, 1.4, 0] },
  );
  const joints = accessor(
    new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    "VEC4",
    4,
  );
  const weights = accessor(
    new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    "VEC4",
    4,
  );
  const indices = accessor(new Uint16Array([0, 1, 2, 1, 3, 2]), "SCALAR", 6);
  const inverseBind = accessor(
    new Float32Array([
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0,
      0, 1, 0, 0, 0, 0, 1,
    ]),
    "MAT4",
    2,
  );
  const times = accessor(new Float32Array([0, 0.5, 1]), "SCALAR", 3, {
    min: [0],
    max: [1],
  });
  const right = accessor(
    new Float32Array([0, 0, 0, 1.6, 0, 0, 0, 0, 0]),
    "VEC3",
    3,
  );
  const left = accessor(
    new Float32Array([0, 0, 0, -1.2, 0, 0, 0, 0, 0]),
    "VEC3",
    3,
  );
  const attachment = accessor(
    new Float32Array([-0.08, 1.42, 0, 0.08, 1.42, 0, 0, 1.7, 0]),
    "VEC3",
    3,
    { min: [-0.08, 1.42, 0], max: [0.08, 1.7, 0] },
  );

  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    buffers: [{ byteLength }],
    bufferViews,
    accessors,
    materials: [
      {
        name: "Magenta",
        doubleSided: true,
        pbrMetallicRoughness: { baseColorFactor: [0.95, 0.03, 0.6, 1] },
      },
      {
        name: "Green",
        doubleSided: true,
        pbrMetallicRoughness: { baseColorFactor: [0.01, 0.85, 0.2, 1] },
      },
    ],
    meshes: [
      {
        primitives: [
          {
            attributes: {
              POSITION: position,
              JOINTS_0: joints,
              WEIGHTS_0: weights,
            },
            indices,
            material: 0,
          },
        ],
      },
      { primitives: [{ attributes: { POSITION: attachment }, material: 1 }] },
    ],
    nodes: [
      { name: "Ribbon", mesh: 0, skin: 0 },
      { name: "Base", children: [2] },
      { children: [3] },
      { name: "Attachment", mesh: 1 },
    ],
    skins: [{ joints: [1, 2], inverseBindMatrices: inverseBind }],
    animations: [
      {
        name: "Sway right",
        samplers: [{ input: times, output: right, interpolation: "LINEAR" }],
        channels: [{ sampler: 0, target: { node: 2, path: "translation" } }],
      },
      {
        name: "Step left",
        samplers: [{ input: times, output: left, interpolation: "STEP" }],
        channels: [{ sampler: 0, target: { node: 2, path: "translation" } }],
      },
    ],
  };
  const binary = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    binary.set(chunk, offset);
    offset += chunk.length;
  }
  update?.(json, binary);
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(jsonBytes.byteLength / 4) * 4;
  const bytes = new Uint8Array(28 + jsonLength + binary.byteLength);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, bytes.byteLength, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  bytes.fill(0x20, 20, 20 + jsonLength);
  bytes.set(jsonBytes, 20);
  view.setUint32(20 + jsonLength, binary.byteLength, true);
  view.setUint32(24 + jsonLength, 0x004e4942, true);
  bytes.set(binary, 28 + jsonLength);
  return bytes;
}

/** Two separately named, rigid source meshes using the same clip fixture. */
export function catalogEditableAssemblyFixture(): Uint8Array {
  return catalogArticulationFixture((json) => {
    delete json.nodes[0].skin;
    json.skins.length = 0;
    const attributes = json.meshes[0].primitives[0].attributes;
    delete attributes.JOINTS_0;
    delete attributes.WEIGHTS_0;
  });
}
