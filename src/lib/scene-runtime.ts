import { Matrix4, Vector3 } from "three";
import type { GameProgram, GameProgramTransform } from "./game-program";
import {
  applyRootPositionOverride,
  composeTransformMatrix,
  resolveSceneTransforms,
  type ResolvedCatalogAttachment,
  type ResolvedScene,
  type SceneEntity,
  type SceneGraphInput,
  type Vec3,
} from "./scene-transform";

// Project snapshots are immutable. Sharing their resolved graph avoids resolving
// every ancestor separately for each rendered entity and each collision query.
const resolvedSnapshots = new WeakMap<SceneGraphInput, ResolvedScene>();
const matrixSnapshots = new WeakMap<SceneGraphInput, boolean>();
/** Cache feature detection too: Formation calls this once per entity/frame. */
export function usesRuntimeSceneMatrices(
  snapshot: SceneGraphInput & { game?: GameProgram },
): boolean {
  const cached = matrixSnapshots.get(snapshot);
  if (cached !== undefined) return cached;
  const enabled =
    !!snapshot.groups?.length ||
    snapshot.entities.some(
      (entity) =>
        !!entity.parentId ||
        Boolean(entity.attachment) ||
        entity.rotation !== undefined ||
        entity.geometry?.kind === "decal",
    ) ||
    snapshot.game?.rules.some((rule) =>
      rule.actions.some(
        (action) =>
          action.type === "animate_transform" && action.channel !== "position",
      ),
    ) === true ||
    // A program's session scales bloom entities on click (game-bloom.ts).
    (snapshot.game !== undefined &&
      snapshot.entities.some((entity) => entity.behavior?.type === "bloom"));
  matrixSnapshots.set(snapshot, enabled);
  return enabled;
}

export function resolveRuntimeScene(snapshot: SceneGraphInput): ResolvedScene {
  let scene = resolvedSnapshots.get(snapshot);
  if (!scene) {
    scene = resolveSceneTransforms(snapshot);
    resolvedSnapshots.set(snapshot, scene);
  }
  return scene;
}

export type CatalogAttachmentPoseResolver = (
  attachment: ResolvedCatalogAttachment,
  target: Matrix4,
) => boolean;

/** Legacy motion axes and game path positions are scene/root-space values.
 * Local rotation and scale inherit their group transform, including shear.
 * A position override suppresses legacy sinusoidal movement.
 * The returned matrix belongs to the caller; cached graph matrices stay intact.
 */
export function runtimeEntityMatrix(
  scene: ResolvedScene,
  entity: SceneEntity,
  time: number,
  override?: GameProgramTransform,
  resolveOverride?: (id: string) => GameProgramTransform | undefined,
  resolveCatalogPose?: CatalogAttachmentPoseResolver,
): Matrix4 {
  const node = scene.entities.get(entity.id);
  if (!node) throw Error("The runtime object is missing from its scene.");
  const target = scene.decalTargets.get(entity.id);
  if (target)
    return runtimeEntityMatrix(
      scene,
      target,
      time,
      resolveOverride?.(target.id),
      resolveOverride,
      resolveCatalogPose,
    ).multiply(node.localMatrix);
  const attachment = scene.attachments.get(entity.id);
  let matrix = node.worldMatrix;
  const local =
    override?.rotation || override?.scale
      ? composeTransformMatrix({
          id: entity.id,
          position: entity.position,
          rotation: override.rotation ?? entity.rotation,
          scale: override.scale ?? entity.scale,
        })
      : node.localMatrix;
  if (attachment) {
    const socket = new Matrix4();
    const posed = resolveCatalogPose?.(attachment, socket) === true;
    matrix = runtimeEntityMatrix(
      scene,
      attachment.parent,
      time,
      resolveOverride?.(attachment.parent.id),
      resolveOverride,
      resolveCatalogPose,
    )
      .multiply(posed ? socket : attachment.restMatrix)
      .multiply(local);
  } else if (local !== node.localMatrix) {
    matrix = local;
    if (node.parentId)
      matrix.premultiply(scene.groups.get(node.parentId)!.worldMatrix);
  }
  if (override?.position)
    return applyRootPositionOverride(matrix, override.position);
  if (entity.stage !== "ready" || entity.behavior?.type !== "move")
    return matrix === node.worldMatrix ? matrix.clone() : matrix;
  if (!Number.isFinite(time)) throw Error("Scene time must be finite.");
  const position: [number, number, number] = attachment
    ? new Vector3().setFromMatrixPosition(matrix).toArray()
    : [...node.worldPosition];
  const axis = entity.behavior.axis ?? "y";
  const index = axis === "x" ? 0 : axis === "y" ? 1 : 2;
  position[index] +=
    Math.sin(time * (entity.behavior.speed ?? 1)) *
    (entity.behavior.amplitude ?? 0.5);
  return applyRootPositionOverride(matrix, position);
}
