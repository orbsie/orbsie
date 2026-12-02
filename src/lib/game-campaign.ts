import { z } from "zod";
import {
  GAME_MODULE_LIMITS,
  createGameModuleStates,
  gameModuleIdSchema,
  type GameModule,
} from "./game-modules";
import {
  GAME_PROGRAM_LIMITS,
  gameProgramSchema,
  type GameProgramState,
} from "./game-program";

const MAX_LEVELS = 6;
const id = gameModuleIdSchema;

export const gameCampaignManifestSchema = z
  .strictObject({
    version: z.literal(1),
    startLevelId: id,
    levels: z
      .array(z.strictObject({ id, label: z.string().trim().min(1).max(80) }))
      .min(2)
      .max(MAX_LEVELS),
    transitions: z
      .array(z.strictObject({ id, fromLevelId: id, toLevelId: id }))
      .min(1)
      .max(MAX_LEVELS - 1),
    finishLevelIds: z.array(id).min(1).max(MAX_LEVELS),
    carry: z.strictObject({
      score: z.boolean(),
      moduleIds: z.array(id).max(GAME_MODULE_LIMITS.maxModules),
    }),
  })
  .superRefine((manifest, context) => {
    const levelIds = new Set(manifest.levels.map(({ id }) => id));
    const finishIds = new Set(manifest.finishLevelIds);
    const transitionIds = new Set(manifest.transitions.map(({ id }) => id));
    const moduleIds = new Set(manifest.carry.moduleIds);
    const outgoing = new Map(
      manifest.transitions.map((edge) => [edge.fromLevelId, edge]),
    );
    const issue = (path: string[], message: string) =>
      context.addIssue({ code: "custom", path, message });

    if (levelIds.size !== manifest.levels.length)
      issue(["levels"], "Campaign level IDs must be unique.");
    if (!levelIds.has(manifest.startLevelId))
      issue(["startLevelId"], "The campaign must start at a declared level.");
    if (
      finishIds.size !== manifest.finishLevelIds.length ||
      manifest.finishLevelIds.some((levelId) => !levelIds.has(levelId))
    )
      issue(
        ["finishLevelIds"],
        "Campaign finishes must be unique declared levels.",
      );
    if (moduleIds.size !== manifest.carry.moduleIds.length)
      issue(["carry", "moduleIds"], "Carried module IDs must be unique.");
    if (transitionIds.size !== manifest.transitions.length)
      issue(["transitions"], "Campaign transition IDs must be unique.");
    if (outgoing.size !== manifest.transitions.length)
      issue(["transitions"], "A level can have only one win transition.");
    if (
      manifest.transitions.some(
        ({ fromLevelId, toLevelId }) =>
          !levelIds.has(fromLevelId) || !levelIds.has(toLevelId),
      )
    )
      issue(
        ["transitions"],
        "Campaign transitions must connect declared levels.",
      );
    if (manifest.finishLevelIds.some((levelId) => outgoing.has(levelId)))
      issue(
        ["finishLevelIds"],
        "A campaign finish cannot have a win transition.",
      );

    const visited = new Set<string>();
    let levelId = manifest.startLevelId;
    while (levelIds.has(levelId) && !visited.has(levelId)) {
      visited.add(levelId);
      const transition = outgoing.get(levelId);
      if (!transition) break;
      levelId = transition.toLevelId;
    }
    if (
      visited.size !== levelIds.size ||
      !finishIds.has(levelId) ||
      outgoing.has(levelId)
    )
      issue(
        ["transitions"],
        "The start must reach every level and end at a campaign finish.",
      );
  });

export type GameCampaignManifest = z.infer<typeof gameCampaignManifestSchema>;

const scoreSchema = z
  .number()
  .min(-GAME_PROGRAM_LIMITS.maxNumericValue)
  .max(GAME_PROGRAM_LIMITS.maxNumericValue);
const runIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const moduleNumber = z.number().min(0).max(GAME_MODULE_LIMITS.maxValue);
const carriedModuleSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("inventory"),
    items: z
      .record(id, moduleNumber.int())
      .refine(
        (items) =>
          Object.keys(items).length <= GAME_MODULE_LIMITS.maxEntriesPerModule,
        "Too many carried inventory entries.",
      ),
  }),
  z.strictObject({ type: z.literal("health"), value: moduleNumber }),
  z.strictObject({ type: z.literal("phases"), active: id }),
]);
const runFields = {
  version: z.literal(1),
  runId: runIdSchema,
  manifestKey: z.string().min(1).max(2_000),
  levelId: id,
  attempt: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  score: scoreSchema,
  modules: z
    .record(id, carriedModuleSchema)
    .refine(
      (modules) => Object.keys(modules).length <= GAME_MODULE_LIMITS.maxModules,
      "Too many carried modules.",
    ),
};

export const gameCampaignRunSchema = z.discriminatedUnion("status", [
  z.strictObject({ ...runFields, status: z.literal("playing") }),
  z.strictObject({
    ...runFields,
    status: z.literal("intermission"),
    pendingLevelId: id,
    transitionId: id,
  }),
  z.strictObject({ ...runFields, status: z.literal("completed") }),
]);

export type GameCampaignRun = z.infer<typeof gameCampaignRunSchema>;
export type GameCampaignLevelSeed = Pick<GameProgramState, "score" | "modules">;
export type GameCampaignLevelReceipt = Pick<
  GameCampaignRun,
  "runId" | "levelId" | "attempt"
> & {
  result: Pick<GameProgramState, "status" | "score" | "modules">;
};

/** Bind a save to its route and carry rules while allowing labels to change. */
function manifestKey(manifest: GameCampaignManifest): string {
  return JSON.stringify([
    manifest.startLevelId,
    manifest.finishLevelIds.slice().sort(),
    manifest.transitions
      .map(
        ({ id, fromLevelId, toLevelId }) => `${id}:${fromLevelId}:${toLevelId}`,
      )
      .sort(),
    manifest.carry.score,
    manifest.carry.moduleIds.slice().sort(),
  ]);
}

function winTransition(manifest: GameCampaignManifest, levelId: string) {
  return manifest.transitions.find(
    ({ fromLevelId }) => fromLevelId === levelId,
  );
}

/** The host supplies a distinct ID for each fresh campaign run. */
export function createGameCampaignRun(
  manifest: GameCampaignManifest,
  runId: string,
): GameCampaignRun {
  const parsed = gameCampaignManifestSchema.parse(manifest);
  return {
    version: 1,
    runId: runIdSchema.parse(runId),
    manifestKey: manifestKey(parsed),
    status: "playing",
    levelId: parsed.startLevelId,
    attempt: 0,
    score: 0,
    modules: {},
  };
}

/** A playing save holds the level-entry state. Restore starts a fresh attempt. */
export function snapshotGameCampaignRun(run: GameCampaignRun): GameCampaignRun {
  return gameCampaignRunSchema.parse(run);
}

export function restoreGameCampaignRun(
  manifest: GameCampaignManifest,
  saved: unknown,
): GameCampaignRun | undefined {
  const parsed = gameCampaignManifestSchema.safeParse(manifest);
  const snapshot = gameCampaignRunSchema.safeParse(saved);
  if (!parsed.success || !snapshot.success) return;
  const run = snapshot.data;
  const campaign = parsed.data;
  if (
    run.manifestKey !== manifestKey(campaign) ||
    !campaign.levels.some(({ id }) => id === run.levelId) ||
    Object.keys(run.modules).some(
      (id) => !campaign.carry.moduleIds.includes(id),
    )
  )
    return;

  if (
    run.status === "completed" &&
    !campaign.finishLevelIds.includes(run.levelId)
  )
    return;
  if (run.status === "intermission") {
    const transition = winTransition(campaign, run.levelId);
    if (
      transition?.id !== run.transitionId ||
      transition.toLevelId !== run.pendingLevelId
    )
      return;
  }
  if (run.status === "playing") {
    if (run.levelId === campaign.startLevelId) {
      if (run.score !== 0 || Object.keys(run.modules).length !== 0) return;
    } else if (!campaign.carry.score && run.score !== 0) return;
    if (run.attempt === Number.MAX_SAFE_INTEGER) return;
    return restartGameCampaignLevel(run);
  }
  return run;
}

export function restartGameCampaignLevel(
  run: GameCampaignRun,
): GameCampaignRun {
  if (run.status !== "playing" || run.attempt === Number.MAX_SAFE_INTEGER)
    return run;
  return { ...run, attempt: run.attempt + 1 };
}

export function advanceGameCampaignRun(
  manifest: GameCampaignManifest,
  run: GameCampaignRun,
  receipt: GameCampaignLevelReceipt,
  isLevelReady?: (levelId: string) => boolean,
): GameCampaignRun {
  const { runId, levelId, attempt, result } = receipt;
  if (
    result.status !== "won" ||
    run.status !== "playing" ||
    run.runId !== runId ||
    run.levelId !== levelId ||
    run.attempt !== attempt ||
    run.manifestKey !== manifestKey(manifest) ||
    !scoreSchema.safeParse(result.score).success
  )
    return run;

  const modules = { ...run.modules };
  for (const id of manifest.carry.moduleIds) {
    if (!result.modules || !Object.hasOwn(result.modules, id)) continue;
    const observed = result.modules[id];
    if (observed?.type === "checkpoints") continue;
    const parsed = carriedModuleSchema.safeParse(observed);
    if (!parsed.success) return run;
    modules[id] = parsed.data;
  }
  const progress = { ...run, score: result.score, modules };
  if (manifest.finishLevelIds.includes(levelId))
    return { ...progress, status: "completed" };
  const transition = winTransition(manifest, levelId);
  if (!transition) return run;

  const intermission = {
    ...progress,
    status: "intermission" as const,
    pendingLevelId: transition.toLevelId,
    transitionId: transition.id,
  };
  return isLevelReady
    ? resumeGameCampaignRun(manifest, intermission, isLevelReady)
    : intermission;
}

export function resumeGameCampaignRun(
  manifest: GameCampaignManifest,
  run: GameCampaignRun,
  isLevelReady: (levelId: string) => boolean,
): GameCampaignRun {
  if (
    run.status !== "intermission" ||
    run.manifestKey !== manifestKey(manifest)
  )
    return run;
  const { pendingLevelId, transitionId, ...progress } = run;
  const transition = winTransition(manifest, run.levelId);
  if (
    transition?.id !== transitionId ||
    transition.toLevelId !== pendingLevelId ||
    !isLevelReady(pendingLevelId)
  )
    return run;
  return {
    ...progress,
    status: "playing",
    levelId: pendingLevelId,
    attempt: 0,
    score: manifest.carry.score ? run.score : 0,
  };
}

export function getGameCampaignLevelSeed(
  manifest: GameCampaignManifest,
  run: GameCampaignRun,
  destinationModules: readonly GameModule[] = [],
): GameCampaignLevelSeed | undefined {
  if (run.status !== "playing" || run.manifestKey !== manifestKey(manifest))
    return;

  const definitions =
    gameProgramSchema.parse({
      modules: destinationModules.length ? destinationModules : undefined,
    }).modules ?? [];
  const modules = createGameModuleStates(definitions);
  if (!modules) return { score: run.score };

  for (const definition of definitions) {
    const { id } = definition;
    if (
      !manifest.carry.moduleIds.includes(id) ||
      !Object.hasOwn(run.modules, id)
    )
      continue;
    const carried = run.modules[id];
    switch (definition.type) {
      case "inventory":
        if (carried.type === "inventory")
          modules[id] = {
            type: "inventory",
            items: Object.fromEntries(
              definition.items.map(({ id: itemId, capacity, initial }) => [
                itemId,
                Object.hasOwn(carried.items, itemId)
                  ? Math.min(capacity, carried.items[itemId])
                  : initial,
              ]),
            ),
          };
        break;
      case "health":
        if (carried.type === "health")
          modules[id] = {
            type: "health",
            value: Math.min(definition.max, carried.value),
          };
        break;
      case "phases":
        if (
          carried.type === "phases" &&
          definition.phases.includes(carried.active)
        )
          modules[id] = { type: "phases", active: carried.active };
        break;
    }
  }
  return { score: run.score, modules };
}
