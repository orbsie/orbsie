import {
  catalogArticulationClipName,
  MAX_ARTICULATION_CLIP_SECONDS,
  MAX_ARTICULATION_CLIPS,
  MAX_ARTICULATION_JOINTS,
} from "./catalog-runtime-profile.mjs";

const MAX_ARTICULATION_MESHES = 64;
const MAX_ARTICULATION_MATERIALS = 32;
const MAX_ARTICULATION_SKINS = 8;
const MAX_ANIMATION_CHANNELS = 128;
const MAX_ANIMATION_KEYS = 16_384;
const MAX_ANIMATION_SAMPLES_PER_CHANNEL = 1_024;
const MAX_COMPONENT = 10_000;

const ACCESSOR_COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const ACCESSOR_READERS = {
  5120: ["getInt8", 1],
  5121: ["getUint8", 1],
  5122: ["getInt16", 2],
  5123: ["getUint16", 2],
  5125: ["getUint32", 4],
  5126: ["getFloat32", 4],
};

export function inspectCatalogArticulation(
  json,
  binary,
  { activeNodes, parents },
  reject,
) {
  const nodes = json.nodes ?? [];
  const meshes = json.meshes ?? [];
  const skins = json.skins ?? [];
  const animations = json.animations ?? [];
  if (
    json.scenes.length !== 1 ||
    activeNodes.size !== nodes.length ||
    json.scenes[0].nodes.some((node) => parents[node])
  ) {
    reject(
      "articulation requires one scene with all nodes reachable from its roots.",
    );
  }
  if (
    nodes.some((node) => node.camera !== undefined) ||
    (json.cameras ?? []).length ||
    meshes.length > MAX_ARTICULATION_MESHES ||
    (json.materials ?? []).length > MAX_ARTICULATION_MATERIALS ||
    (json.accessors ?? []).length > 512 ||
    (json.bufferViews ?? []).length > 512
  ) {
    reject("articulation scene resources exceed their supported limits.");
  }
  if (
    !Array.isArray(skins) ||
    skins.length > MAX_ARTICULATION_SKINS ||
    !Array.isArray(animations) ||
    animations.length > MAX_ARTICULATION_CLIPS
  ) {
    reject("articulation skin or clip count exceeds the supported limit.");
  }
  for (const node of nodes) {
    if (
      node.name !== undefined &&
      (typeof node.name !== "string" || node.name.length > 160)
    )
      reject("articulation node name is invalid.");
    if (node.scale?.some((value) => value < 0.0001 || value > 100))
      reject("articulation node scale must be positive and bounded.");
    if (node.rotation && Math.abs(Math.hypot(...node.rotation) - 1) > 0.01)
      reject("articulation node rotation must be a unit quaternion.");
  }

  const view = new DataView(
    binary.buffer,
    binary.byteOffset,
    binary.byteLength,
  );
  const accessors = new Map();
  function accessorAt(index, description) {
    if (!Number.isSafeInteger(index) || !json.accessors[index])
      reject(`${description} accessor is missing.`);
    const cached = accessors.get(index);
    if (cached) return cached;
    const accessor = json.accessors[index];
    const bufferView = json.bufferViews[accessor.bufferView];
    const components = ACCESSOR_COMPONENTS[accessor.type];
    const [read, size] = ACCESSOR_READERS[accessor.componentType];
    if (!components) reject(`${description} accessor shape is unsupported.`);
    const start = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const stride = bufferView.byteStride ?? components * size;
    if (start % size || stride % size)
      reject(`${description} accessor is misaligned.`);
    const result = {
      ...accessor,
      components,
      get: (element, component = 0) =>
        view[read](start + element * stride + component * size, true),
    };
    accessors.set(index, result);
    return result;
  }

  const usedSkins = new Set();
  const checkedPrimitives = new WeakMap();
  for (const node of nodes) {
    const skin = node.skin === undefined ? undefined : skins[node.skin];
    if (
      node.skin !== undefined &&
      (!Number.isSafeInteger(node.skin) || !skin || node.mesh === undefined)
    )
      reject("skin references a missing skin or mesh.");
    if (skin) usedSkins.add(node.skin);
    if (node.mesh === undefined) continue;
    for (const primitive of meshes[node.mesh].primitives) {
      const { attributes } = primitive;
      if (
        (attributes.JOINTS_0 !== undefined) !== Boolean(skin) ||
        (attributes.WEIGHTS_0 !== undefined) !== Boolean(skin)
      ) {
        reject(
          "skinned primitives require JOINTS_0 and WEIGHTS_0 only on skinned nodes.",
        );
      }
      let tested = checkedPrimitives.get(primitive);
      if (!tested) {
        const position = accessorAt(attributes.POSITION, "POSITION");
        for (const [name, index] of Object.entries(attributes)) {
          const accessor = accessorAt(index, name);
          if (accessor.componentType !== 5126) continue;
          for (let element = 0; element < accessor.count; element++) {
            for (
              let component = 0;
              component < accessor.components;
              component++
            ) {
              if (
                !(Math.abs(accessor.get(element, component)) <= MAX_COMPONENT)
              )
                reject(
                  `${name} contains non-finite or out-of-range vertex data.`,
                );
            }
          }
        }
        if (primitive.indices !== undefined) {
          const indices = accessorAt(primitive.indices, "triangle index");
          if (indices.normalized)
            reject("triangle indices cannot be normalized.");
          for (let element = 0; element < indices.count; element++) {
            if (indices.get(element) >= position.count)
              reject("triangle index exceeds its vertex accessor.");
          }
        }
        tested = new Set();
        checkedPrimitives.set(primitive, tested);
      }
      if (!skin || tested.has(node.skin)) continue;
      const joints = accessorAt(attributes.JOINTS_0, "JOINTS_0");
      const weights = accessorAt(attributes.WEIGHTS_0, "WEIGHTS_0");
      const weightMaximum = { 5121: 255, 5123: 65535, 5126: 1 }[
        weights.componentType
      ];
      if (
        !Array.isArray(skin.joints) ||
        ![5121, 5123].includes(joints.componentType) ||
        joints.normalized ||
        !weightMaximum ||
        Boolean(weights.normalized) !== (weights.componentType !== 5126)
      ) {
        reject("joint indices or weights use an unsupported accessor.");
      }
      for (let element = 0; element < joints.count; element++) {
        let sum = 0;
        for (let component = 0; component < 4; component++) {
          const joint = joints.get(element, component);
          const weight = weights.get(element, component) / weightMaximum;
          if (joint >= skin.joints.length || !(weight >= 0 && weight <= 1))
            reject("skin joint index or weight is outside its range.");
          sum += weight;
        }
        if (!(sum > 0 && Math.abs(sum - 1) <= 0.02))
          reject("skin weights must sum to one.");
      }
      tested.add(node.skin);
    }
  }

  for (const [index, skin] of skins.entries()) {
    if (
      !usedSkins.has(index) ||
      !Array.isArray(skin.joints) ||
      skin.joints.length < 1 ||
      skin.joints.length > MAX_ARTICULATION_JOINTS ||
      skin.joints.some((joint) => !activeNodes.has(joint)) ||
      new Set(skin.joints).size !== skin.joints.length ||
      (skin.skeleton !== undefined && !activeNodes.has(skin.skeleton))
    ) {
      reject("skin joints must be unique nodes in the active scene.");
    }
    if (skin.inverseBindMatrices === undefined) continue;
    const bind = accessorAt(skin.inverseBindMatrices, "inverse bind matrices");
    if (
      bind.type !== "MAT4" ||
      bind.componentType !== 5126 ||
      bind.normalized ||
      bind.count !== skin.joints.length
    ) {
      reject("the skin must have one float inverse bind matrix per joint.");
    }
    for (let element = 0; element < bind.count; element++) {
      for (let component = 0; component < 16; component++) {
        const value = bind.get(element, component);
        if (
          !(Math.abs(value) <= MAX_COMPONENT) ||
          (component % 4 === 3 &&
            Math.abs(value - (component === 15 ? 1 : 0)) > 0.0001)
        ) {
          reject("skin inverse bind matrix is non-finite or non-affine.");
        }
      }
    }
  }

  let totalKeys = 0;
  const clips = animations.map((animation, index) => {
    if (
      !Array.isArray(animation?.channels) ||
      !Array.isArray(animation.samplers) ||
      animation.channels.length < 1 ||
      animation.channels.length > MAX_ANIMATION_CHANNELS ||
      animation.samplers.length < 1 ||
      animation.samplers.length > animation.channels.length
    ) {
      reject(
        "clip channel and sampler counts are outside the supported limits.",
      );
    }
    let durationSeconds = 0;
    const targets = new Set();
    const usedSamplers = new Set();
    for (const channel of animation.channels) {
      const { node, path } = channel?.target ?? {};
      const sampler = animation.samplers[channel?.sampler];
      if (
        !activeNodes.has(node) ||
        nodes[node].matrix !== undefined ||
        !["translation", "rotation", "scale"].includes(path) ||
        !sampler ||
        !Number.isSafeInteger(channel.sampler) ||
        !["STEP", "LINEAR"].includes(sampler.interpolation ?? "LINEAR")
      ) {
        reject(
          "clip channels require active TRS nodes and LINEAR or STEP interpolation.",
        );
      }
      const key = `${node}:${path}`;
      if (targets.has(key)) reject("clip repeats a target path.");
      targets.add(key);
      usedSamplers.add(channel.sampler);
      const times = accessorAt(sampler.input, "animation input");
      const values = accessorAt(sampler.output, "animation output");
      totalKeys += times.count;
      if (
        times.type !== "SCALAR" ||
        times.componentType !== 5126 ||
        times.normalized ||
        values.componentType !== 5126 ||
        values.normalized ||
        values.type !== (path === "rotation" ? "VEC4" : "VEC3") ||
        values.count !== times.count ||
        times.count > MAX_ANIMATION_SAMPLES_PER_CHANNEL ||
        totalKeys > MAX_ANIMATION_KEYS
      ) {
        reject(
          "clip samples are outside the supported accessor or count limits.",
        );
      }
      let previous = -1;
      for (let element = 0; element < times.count; element++) {
        const time = times.get(element);
        if (!(
          time > previous &&
          time >= 0 &&
          time <= MAX_ARTICULATION_CLIP_SECONDS
        ))
          reject("clip key times must increase within the allowed duration.");
        previous = time;
        const components = Array.from(
          { length: values.components },
          (_, component) => values.get(element, component),
        );
        if (
          !components.every((value) => Math.abs(value) <= MAX_COMPONENT) ||
          (path === "scale" &&
            components.some((value) => value < 0.0001 || value > 100)) ||
          (path === "rotation" &&
            Math.abs(Math.hypot(...components) - 1) > 0.01)
        ) {
          reject("clip contains non-finite or unbounded transform samples.");
        }
      }
      durationSeconds = Math.max(durationSeconds, previous);
    }
    if (usedSamplers.size !== animation.samplers.length || durationSeconds <= 0)
      reject("clip must have a positive duration and no unused samplers.");
    return {
      id: `clip-${index}`,
      name: catalogArticulationClipName(animation.name, index),
      durationSeconds,
    };
  });
  return { kind: skins.length ? "skinned" : "articulated", clips };
}
