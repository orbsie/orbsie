import {
  levelLayoutErrorCodes,
  type LevelLayoutErrorCode,
} from "./level-layout-errors";

export const sceneApplicationReasons = [
  "duplicate-scene-id",
  "entity-limit",
  "group-limit",
  "missing-group-parent",
  "self-parent",
  "missing-game-entity",
  "unready-game-entity",
  "grid-spawn-controller-required",
  "missing-grid-spawn-group",
  "grid-spawn-out-of-range",
  "stale-model-recipe",
  "ineligible-model-recipe",
  "invalid-model-recipe-patch",
  "missing-game-module",
  "stale-game-module",
  "invalid-game-module",
  "missing-level-layout",
  "invalid-level-layout",
  "missing-parametric-assembly",
  "stale-parametric-assembly",
  "customized-parametric-assembly",
  "invalid-parametric-assembly-edit",
] as const;

export type SceneApplicationReason = (typeof sceneApplicationReasons)[number];

export type SceneApplicationDetail = {
  reason: SceneApplicationReason;
  missingEntityRefs?: number;
  unreadyEntityRefs?: number;
  levelLayoutIssue?: LevelLayoutErrorCode;
};

export class SceneApplicationError extends Error {
  constructor(
    message: string,
    readonly detail: SceneApplicationDetail,
  ) {
    super(message);
    this.name = "SceneApplicationError";
  }
}

export function safeSceneApplicationDetail(
  value: unknown,
): SceneApplicationDetail | undefined {
  if (!value || typeof value !== "object") return;
  const { reason, missingEntityRefs, unreadyEntityRefs, levelLayoutIssue } =
    value as Record<string, unknown>;
  if (!(sceneApplicationReasons as readonly unknown[]).includes(reason)) return;
  const boundedCount = (count: unknown): count is number =>
    typeof count === "number" &&
    Number.isSafeInteger(count) &&
    count >= 0 &&
    count <= 1024;
  return {
    reason: reason as SceneApplicationReason,
    ...(reason === "invalid-level-layout" &&
    (levelLayoutErrorCodes as readonly unknown[]).includes(levelLayoutIssue)
      ? { levelLayoutIssue: levelLayoutIssue as LevelLayoutErrorCode }
      : {}),
    ...(boundedCount(missingEntityRefs) ? { missingEntityRefs } : {}),
    ...(boundedCount(unreadyEntityRefs) ? { unreadyEntityRefs } : {}),
  };
}
