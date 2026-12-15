// A small deterministic software rasterizer for baked GLBs. It renders
// orthographic silhouettes for golden images and shaded contact sheets for
// review, using only IEEE float math so output is identical on every host.
import { unzlibSync, zlibSync } from "fflate";

export type RasterPrimitive = {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  color: [number, number, number];
};

type GltfDocument = {
  accessors: {
    bufferView: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
  }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
  materials?: {
    pbrMetallicRoughness?: { baseColorFactor?: number[] };
  }[];
  meshes: {
    primitives: {
      attributes: { POSITION: number; NORMAL?: number };
      indices?: number;
      material?: number;
    }[];
  }[];
};

/** Read the primitives of an Orbsie-baked GLB (one mesh, one buffer). */
export function readGlbPrimitives(glb: Uint8Array): RasterPrimitive[] {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(
    new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)),
  ) as GltfDocument;
  const binStart = 20 + jsonLength + 8;
  const accessor = (index: number) => {
    const { bufferView, byteOffset, componentType, count, type } =
      json.accessors[index];
    const viewInfo = json.bufferViews[bufferView];
    const width = type === "VEC3" ? 3 : 1;
    const start = binStart + (viewInfo.byteOffset ?? 0) + (byteOffset ?? 0);
    const bytes = glb.slice(start, start + count * width * 4);
    return componentType === 5126
      ? new Float32Array(bytes.buffer)
      : new Uint32Array(bytes.buffer);
  };
  return json.meshes[0].primitives.map((primitive) => {
    const positions = accessor(primitive.attributes.POSITION) as Float32Array;
    const normals =
      primitive.attributes.NORMAL === undefined
        ? new Float32Array(positions.length)
        : (accessor(primitive.attributes.NORMAL) as Float32Array);
    const indices =
      primitive.indices === undefined
        ? Uint32Array.from({ length: positions.length / 3 }, (_, i) => i)
        : (accessor(primitive.indices) as Uint32Array);
    const factor = json.materials?.[primitive.material ?? 0]
      ?.pbrMetallicRoughness?.baseColorFactor ?? [0.7, 0.7, 0.7];
    return {
      positions,
      normals,
      indices,
      color: [factor[0], factor[1], factor[2]],
    };
  });
}

export type RasterView = {
  /** Degrees about +Y; 0 looks down -Z (front). */
  yaw: number;
  /** Degrees of downward tilt. */
  pitch: number;
};

export const FRONT_VIEW: RasterView = { yaw: 0, pitch: 0 };
export const HERO_VIEW: RasterView = { yaw: 35, pitch: 22 };

function project(view: RasterView) {
  const yaw = (view.yaw * Math.PI) / 180;
  const pitch = (view.pitch * Math.PI) / 180;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // Camera basis: right, up and toward-viewer vectors.
  const right = [cy, 0, -sy];
  const forward = [sy * cp, sp, cy * cp];
  const up = [-sy * sp, cp, -cy * sp];
  return (x: number, y: number, z: number) => [
    x * right[0] + y * right[1] + z * right[2],
    x * up[0] + y * up[1] + z * up[2],
    x * forward[0] + y * forward[1] + z * forward[2],
  ];
}

function toLinear(value: number) {
  return Math.pow(value, 1 / 2.2);
}

export type RasterImage = {
  width: number;
  height: number;
  /** RGB bytes. */
  pixels: Uint8Array;
  /** Coverage mask, 1 where geometry covers the pixel center. */
  mask: Uint8Array;
};

/**
 * Render primitives orthographically, fitting the projected bounds with a
 * small margin. Silhouette mode writes black on white; shaded mode uses a
 * key light, sky fill and the baked normals.
 */
export function rasterize(
  primitives: readonly RasterPrimitive[],
  options: {
    width: number;
    height: number;
    view?: RasterView;
    mode?: "silhouette" | "shaded";
    background?: [number, number, number];
  },
): RasterImage {
  const { width, height } = options;
  const view = options.view ?? FRONT_VIEW;
  const mode = options.mode ?? "shaded";
  const transform = project(view);
  const rotateNormal = project(view);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const projected = primitives.map(({ positions }) => {
    const out = new Float64Array(positions.length);
    for (let index = 0; index < positions.length; index += 3) {
      const [x, y, z] = transform(
        positions[index],
        positions[index + 1],
        positions[index + 2],
      );
      out[index] = x;
      out[index + 1] = y;
      out[index + 2] = z;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return out;
  });
  const margin = 0.06;
  const scale = Math.min(
    (width * (1 - 2 * margin)) / Math.max(1e-9, maxX - minX),
    (height * (1 - 2 * margin)) / Math.max(1e-9, maxY - minY),
  );
  const offsetX = width / 2 - ((minX + maxX) / 2) * scale;
  const offsetY = height / 2 + ((minY + maxY) / 2) * scale;
  const depth = new Float64Array(width * height).fill(-Infinity);
  const pixels = new Uint8Array(width * height * 3);
  const background = options.background ?? [255, 255, 255];
  for (let index = 0; index < width * height; index += 1)
    pixels.set(background, index * 3);
  const mask = new Uint8Array(width * height);
  const light = (() => {
    const vector = [-0.45, 0.8, 0.4];
    const length = Math.hypot(...vector);
    return vector.map((value) => value / length);
  })();
  primitives.forEach((primitive, primitiveIndex) => {
    const points = projected[primitiveIndex];
    const { indices, normals, color } = primitive;
    for (let triangle = 0; triangle < indices.length; triangle += 3) {
      const ids = [
        indices[triangle],
        indices[triangle + 1],
        indices[triangle + 2],
      ];
      const sx = ids.map((id) => points[id * 3] * scale + offsetX);
      const sy = ids.map((id) => -points[id * 3 + 1] * scale + offsetY);
      const sz = ids.map((id) => points[id * 3 + 2]);
      const area =
        (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0]);
      if (Math.abs(area) < 1e-12) continue;
      const left = Math.max(0, Math.floor(Math.min(...sx)));
      const right = Math.min(width - 1, Math.ceil(Math.max(...sx)));
      const top = Math.max(0, Math.floor(Math.min(...sy)));
      const bottom = Math.min(height - 1, Math.ceil(Math.max(...sy)));
      for (let py = top; py <= bottom; py += 1)
        for (let px = left; px <= right; px += 1) {
          const cx = px + 0.5;
          const cy = py + 0.5;
          const w0 =
            ((sx[1] - cx) * (sy[2] - cy) - (sx[2] - cx) * (sy[1] - cy)) / area;
          const w1 =
            ((sx[2] - cx) * (sy[0] - cy) - (sx[0] - cx) * (sy[2] - cy)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * sz[0] + w1 * sz[1] + w2 * sz[2];
          const pixel = py * width + px;
          if (z <= depth[pixel]) continue;
          depth[pixel] = z;
          mask[pixel] = 1;
          if (mode === "silhouette") {
            pixels.set([0, 0, 0], pixel * 3);
            continue;
          }
          let nx = 0;
          let ny = 0;
          let nz = 0;
          [w0, w1, w2].forEach((weight, corner) => {
            const id = ids[corner] * 3;
            nx += weight * normals[id];
            ny += weight * normals[id + 1];
            nz += weight * normals[id + 2];
          });
          const length = Math.hypot(nx, ny, nz) || 1;
          const [vx, vy, vz] = rotateNormal(
            nx / length,
            ny / length,
            nz / length,
          );
          // Light is fixed in camera space so every view reads the same.
          const diffuse = Math.max(
            0,
            vx * light[0] + vy * light[1] + vz * light[2],
          );
          const sky = 0.5 + 0.5 * vy;
          const shade = 0.18 + 0.22 * sky + 0.75 * diffuse;
          pixels.set(
            color.map((channel) =>
              Math.round(255 * Math.min(1, toLinear(channel) * shade)),
            ),
            pixel * 3,
          );
        }
    }
  });
  return { width, height, pixels, mask };
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Encode RGB (3 channels) or gray (1 channel) bytes as a PNG. */
export function encodePng(
  width: number,
  height: number,
  data: Uint8Array,
  channels: 1 | 3 = 3,
): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = channels === 3 ? 2 : 0;
  const stride = width * channels;
  const raw = new Uint8Array((stride + 1) * height);
  for (let row = 0; row < height; row += 1)
    raw.set(
      data.subarray(row * stride, (row + 1) * stride),
      row * (stride + 1) + 1,
    );
  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlibSync(raw, { level: 9 })),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Tile equally sized RGB images into a grid. */
export function contactSheet(
  images: readonly RasterImage[],
  columns: number,
): RasterImage {
  const { width, height } = images[0];
  const rows = Math.ceil(images.length / columns);
  const sheetWidth = width * columns;
  const sheetHeight = height * rows;
  const pixels = new Uint8Array(sheetWidth * sheetHeight * 3).fill(255);
  const mask = new Uint8Array(sheetWidth * sheetHeight);
  images.forEach((image, index) => {
    const ox = (index % columns) * width;
    const oy = Math.floor(index / columns) * height;
    for (let row = 0; row < height; row += 1)
      pixels.set(
        image.pixels.subarray(row * width * 3, (row + 1) * width * 3),
        ((oy + row) * sheetWidth + ox) * 3,
      );
  });
  return { width: sheetWidth, height: sheetHeight, pixels, mask };
}

/** Decode a PNG written by encodePng (8-bit, filter 0 rows). */
export function decodePng(bytes: Uint8Array): {
  width: number;
  height: number;
  channels: number;
  data: Uint8Array;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 3;
  const idat: Uint8Array[] = [];
  while (offset < bytes.length) {
    const length = view.getUint32(offset);
    const type = new TextDecoder().decode(
      bytes.subarray(offset + 4, offset + 8),
    );
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      channels = data[9] === 2 ? 3 : 1;
    } else if (type === "IDAT") idat.push(data);
    offset += 12 + length;
  }
  const joined = new Uint8Array(
    idat.reduce((total, part) => total + part.length, 0),
  );
  let cursor = 0;
  for (const part of idat) {
    joined.set(part, cursor);
    cursor += part.length;
  }
  const raw = unzlibSync(joined);
  const stride = width * channels;
  const data = new Uint8Array(stride * height);
  for (let row = 0; row < height; row += 1) {
    if (raw[row * (stride + 1)] !== 0) throw Error("Unsupported PNG filter.");
    data.set(
      raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1)),
      row * stride,
    );
  }
  return { width, height, channels, data };
}
